import type { Psql } from './create-psql-types.mts'
import { DEFAULT_CURSOR_BATCH_SIZE, resolveCursorOptions } from './cursor-support.mts'
import type {
  CursorGeneratorOptions,
  CursorQueryInput,
  CursorQueryValues,
} from './cursor-types.mts'
import {
  assertLeadingQueryAnnotation,
  extractLeadingQueryAnnotation,
} from './prepared-statement-name.mts'
import type { QueryOptions, TransactionQuery } from './types.mts'

export interface CursorRunResult<Row> {
  rowsRead: number
  /** False only when the read drained the query; a row cap, early stop, abort, or error leaves it true. */
  hasMore: boolean
  /** The last row yielded. The caller may have failed on it, so it is not proof of finished work. */
  lastRow?: Row
}

/** Cursor options without `query`, which a cursor ignores: it needs the transaction's client. */
type CursorReadOptions = Omit<CursorGeneratorOptions, 'query'>

export type BoundedCursorOptions<Row> = CursorReadOptions & {
  /** Not supported. Use `resolveCursorOptionsFromQueryOptions` to read on a transaction. */
  query?: never
  /**
   * Most rows to yield. Omit it only for reads that must be complete. The query becomes a subquery,
   * so it cannot have a comment after a closing semicolon.
   */
  maxRows?: number
  /**
   * Runs once when the read ends, even after an early stop or an error; not when options are rejected.
   * If the read failed and this throws too, the caller gets the read error with this one as its `cause`.
   */
  onComplete?: (result: CursorRunResult<Row>) => void
}

export interface BoundedCursorApiOptions {
  /** Observes each statement before its cursor opens, such as a query capture. */
  onBeforeQuery?: (input: CursorQueryInput, values?: CursorQueryValues) => void
}

/** Wraps the cursor generator with a row cap and a report of whether rows remain. */
export function createBoundedCursorApi(
  psql: Pick<Psql, 'createAsyncGeneratorFromCursor'>,
  { onBeforeQuery }: BoundedCursorApiOptions = {},
) {
  async function* createAsyncGeneratorFromCursor<Row = Record<string, unknown>>(
    input: CursorQueryInput,
    valuesOrOptions?: CursorQueryValues | BoundedCursorOptions<Row>,
    options: BoundedCursorOptions<Row> = {},
  ): AsyncGenerator<Row, CursorRunResult<Row>, void> {
    const resolved = boundCursorQuery(input, valuesOrOptions, options)
    const { maxRows, onComplete, ...cursorOptions } = resolved.options
    const result: CursorRunResult<Row> = { rowsRead: 0, hasMore: true }
    let failure: { error: unknown } | undefined
    try {
      onBeforeQuery?.(resolved.input, resolved.values)
      for await (const row of psql.createAsyncGeneratorFromCursor<Row>(
        resolved.input,
        resolved.values,
        cursorOptions,
      )) {
        if (result.rowsRead === maxRows) return { ...result }
        result.rowsRead++
        result.lastRow = row
        yield row
      }
      // An aborted cursor ends like a drained one.
      result.hasMore = cursorOptions.abortSignal?.aborted ?? false
      return { ...result }
    } catch (error) {
      failure = { error }
      throw error
    } finally {
      reportCompletion(() => onComplete?.({ ...result }), failure)
    }
  }

  return { createAsyncGeneratorFromCursor }
}

/** Keeps a cursor read on the caller's transaction; outside one it defaults to the read pool. */
export function resolveCursorOptionsFromQueryOptions(
  options: QueryOptions,
  batchSize: number,
): CursorReadOptions {
  if (options.query && !('client' in options.query)) {
    throw new Error('Cursor read requires query.client to preserve transaction visibility')
  }
  const client = (options.query as TransactionQuery | undefined)?.client ?? options.client
  return client
    ? { batchSize, readOnly: false, client }
    : { batchSize, readOnly: options.readOnly ?? true }
}

/** An error from the callback must not replace the read error, which the caller may retry on. */
function reportCompletion(report: () => void, failure?: { error: unknown }): void {
  try {
    report()
  } catch (error) {
    if (!failure) throw error
    if (failure.error instanceof Error) failure.error.cause ??= error
  }
}

function boundCursorQuery<Row>(
  input: CursorQueryInput,
  valuesOrOptions: CursorQueryValues | BoundedCursorOptions<Row>,
  options: BoundedCursorOptions<Row>,
) {
  const { finalOptions, values: explicitValues } = resolveCursorOptions<BoundedCursorOptions<Row>>(
    valuesOrOptions,
    options,
  )
  const { batchSize, maxRows } = finalOptions
  if (batchSize !== undefined && (!Number.isSafeInteger(batchSize) || batchSize < 1)) {
    throw new RangeError('batchSize must be a positive safe integer')
  }
  const values = explicitValues ?? (typeof input === 'string' ? undefined : input.values)
  if (maxRows === undefined) return { input, values, options: finalOptions }
  // One row past the cap is read to learn whether more remain, so the cap itself needs headroom.
  if (!Number.isSafeInteger(maxRows) || !Number.isSafeInteger(maxRows + 1) || maxRows < 1) {
    throw new RangeError('maxRows must be a positive safe integer')
  }
  assertLeadingQueryAnnotation(input)
  const text = typeof input === 'string' ? input : input.text
  const annotation = extractLeadingQueryAnnotation(text) ?? 'boundedCursor'
  const boundedValues = [...(values ?? []), maxRows + 1]
  return {
    input: `/* ${annotation} */ SELECT * FROM (${text.trimEnd().replace(/;$/, '')}\n) bounded_cursor_rows LIMIT $${boundedValues.length}`,
    values: boundedValues,
    options: {
      ...finalOptions,
      batchSize: Math.min(batchSize ?? DEFAULT_CURSOR_BATCH_SIZE, maxRows + 1),
    },
  }
}
