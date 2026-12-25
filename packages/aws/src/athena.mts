import type { AthenaColumnInfo, AthenaQueryClient, AthenaRow } from './athena-client.mts'

export type {
  AthenaExecutionOutput,
  AthenaQueryClient,
  AthenaResultsOutput,
  AthenaStartInput,
} from './athena-client.mts'

const DEFAULT_DEADLINE_MS = 60_000
const DEFAULT_INITIAL_POLL_MS = 500
const DEFAULT_MAX_POLL_MS = 5_000
const POLL_BACKOFF_FACTOR = 1.5
const DEFAULT_MAX_ROWS = 5_000
// The most rows GetQueryResults returns at once.
const RESULTS_PAGE_SIZE = 1_000

/** A positional `?` value. Strings are sent as quoted SQL literals, and numbers as they are. */
export type AthenaParameter = string | number

export interface RunAthenaQueryOptions {
  client: AthenaQueryClient
  sql: string
  params?: readonly AthenaParameter[]
  workgroup: string
  catalog: string
  database: string
  /** Time to wait for the query to finish before it is stopped. Defaults to 60 seconds. */
  deadlineMs?: number
  /** Wait before the second poll. Each later wait is 1.5 times longer. Defaults to 500. */
  initialPollMs?: number
  /** Longest wait between polls. Defaults to 5000. */
  maxPollMs?: number
  /** A larger result throws instead of filling the memory. Defaults to 5000. */
  maxRows?: number
  /** Set for a statement that returns no rows, such as DELETE. */
  skipResults?: boolean
  /** Receives the error when an abandoned query could not be stopped, and so may still be billed. */
  onStopError: (error: unknown) => void
}

export class AthenaQueryError extends Error {
  override name = 'AthenaQueryError'
  readonly queryExecutionId: string | undefined
  /** `FAILED` or `CANCELLED`, when Athena ended the query. */
  readonly state: string | undefined
  /** Athena's explanation. It can quote parts of the query. */
  readonly reason: string | undefined

  constructor(message: string, queryExecutionId?: string, state?: string, reason?: string) {
    super(message)
    this.queryExecutionId = queryExecutionId
    this.state = state
    this.reason = reason
  }
}

export class AthenaQueryTimeoutError extends AthenaQueryError {
  override name = 'AthenaQueryTimeoutError'
}

export class AthenaRowLimitError extends AthenaQueryError {
  override name = 'AthenaRowLimitError'
  readonly maxRows: number

  constructor(maxRows: number, queryExecutionId: string) {
    super('Athena result exceeded its row limit', queryExecutionId)
    this.maxRows = maxRows
  }
}

/** Athena reads a `?` parameter as the text of an SQL literal, so a string must be quoted. */
export function toAthenaParameter(value: AthenaParameter): string {
  if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`
  if (!Number.isFinite(value)) throw new TypeError('Athena parameter must be a finite number')
  return String(value)
}

const NUMERIC_TYPES = new Set(
  'tinyint smallint integer bigint float real double decimal'.split(' '),
)

/**
 * Converts one result cell, which Athena returns as text. Numeric types become numbers, so a `bigint`
 * or `decimal` beyond the safe integer range loses precision; cast it to `varchar` in the query.
 * Booleans become booleans, a missing value becomes null, and every other type stays text.
 */
export function convertAthenaValue(
  type: string,
  value: string | undefined,
): string | number | boolean | null {
  if (value === undefined) return null
  if (NUMERIC_TYPES.has(type)) return Number(value)
  return type === 'boolean' ? value === 'true' : value
}

/**
 * Runs one query and returns its rows, keyed by column name. `T` is not checked at run time.
 *
 * When the deadline passes or a poll fails, the query is stopped, because it would keep scanning and
 * billing, and the original error is thrown. The deadline is checked between polls: it does not cover
 * reading the results, and it cannot interrupt a client call that hangs.
 */
export async function runAthenaQuery<T = Record<string, unknown>>(
  options: RunAthenaQueryOptions,
): Promise<T[]> {
  const { client, params = [], onStopError } = options
  const { initialPollMs = DEFAULT_INITIAL_POLL_MS, maxPollMs = DEFAULT_MAX_POLL_MS } = options
  if (!(initialPollMs > 0 && maxPollMs > 0)) throw new RangeError('Poll waits must be positive')
  const deadline = Date.now() + (options.deadlineMs ?? DEFAULT_DEADLINE_MS)
  if (Number.isNaN(deadline)) throw new RangeError('deadlineMs must be a number')
  const { QueryExecutionId } = await client.startQueryExecution({
    QueryString: options.sql,
    WorkGroup: options.workgroup,
    QueryExecutionContext: { Catalog: options.catalog, Database: options.database },
    ...(params.length > 0 && { ExecutionParameters: params.map(toAthenaParameter) }),
  })
  if (!QueryExecutionId) throw new AthenaQueryError('Athena returned no query execution ID')

  try {
    await waitForQuery(client, QueryExecutionId, { deadline, initialPollMs, maxPollMs })
  } catch (error) {
    const hasEnded = error instanceof AthenaQueryError && error.state !== undefined
    if (!hasEnded) await client.stopQueryExecution({ QueryExecutionId }).catch(onStopError)
    throw error
  }
  return options.skipResults ? [] : ((await readRows(QueryExecutionId, options)) as T[])
}

async function waitForQuery(
  client: AthenaQueryClient,
  QueryExecutionId: string,
  timing: { deadline: number; initialPollMs: number; maxPollMs: number },
): Promise<void> {
  let pollMs = Math.min(timing.initialPollMs, timing.maxPollMs)
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- each poll depends on the one before it
    const { QueryExecution } = await client.getQueryExecution({ QueryExecutionId })
    const { State, StateChangeReason } = QueryExecution?.Status ?? {}
    if (State === 'SUCCEEDED') return
    if (State === 'FAILED' || State === 'CANCELLED') {
      throw new AthenaQueryError('Athena query failed', QueryExecutionId, State, StateChangeReason)
    }
    const remainingMs = timing.deadline - Date.now()
    if (remainingMs <= 0) {
      throw new AthenaQueryTimeoutError('Athena query exceeded its deadline', QueryExecutionId)
    }
    // oxlint-disable-next-line no-await-in-loop -- waits between polls
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, remainingMs)))
    pollMs = Math.min(timing.maxPollMs, Math.ceil(pollMs * POLL_BACKOFF_FACTOR))
  }
}

async function readRows(
  QueryExecutionId: string,
  { client, maxRows = DEFAULT_MAX_ROWS }: RunAthenaQueryOptions,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let columns: AthenaColumnInfo[] | undefined
  let NextToken: string | undefined
  do {
    // oxlint-disable-next-line no-await-in-loop -- each page names the next one
    const page = await client.getQueryResults({
      QueryExecutionId,
      MaxResults: RESULTS_PAGE_SIZE,
      ...(NextToken !== undefined && { NextToken }),
    })
    const pageRows = page.ResultSet?.Rows ?? []
    // The first row of a SELECT result repeats the column names.
    const values = columns ? pageRows : pageRows.slice(1)
    columns ??= page.ResultSet?.ResultSetMetadata?.ColumnInfo ?? []
    for (const row of values) rows.push(toRecord(columns, row))
    if (rows.length > maxRows) throw new AthenaRowLimitError(maxRows, QueryExecutionId)
    NextToken = page.NextToken
  } while (NextToken)
  return rows
}

function toRecord(columns: AthenaColumnInfo[], { Data }: AthenaRow): Record<string, unknown> {
  return Object.fromEntries(
    columns.map(({ Label, Name, Type }, index) => [
      Label ?? Name ?? String(index),
      convertAthenaValue(Type ?? 'varchar', Data?.[index]?.VarCharValue),
    ]),
  )
}
