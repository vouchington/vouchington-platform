import type pg from 'pg'

import type { ClientQueryTimingExtras } from './execute-client-query.mts'
import type { QueryValues, TransactionIsolationLevel } from './types.mts'

const ACTIVE_SQL_TRANSACTION = '25001'
const NESTED_BEGIN_MESSAGE =
  'Cannot begin a transaction on a pool client that already has a transaction open'

type PipelineFlag = { pipeline?: boolean | undefined }

// A lookup, not interpolation, so an untyped caller cannot inject SQL into BEGIN.
const BEGIN_STATEMENTS: Record<TransactionIsolationLevel, string> = {
  'repeatable read': 'BEGIN ISOLATION LEVEL REPEATABLE READ',
  serializable: 'BEGIN ISOLATION LEVEL SERIALIZABLE',
}

export type TransactionStartOptions = {
  statementTimeoutMs?: number | undefined
  isolationLevel?: TransactionIsolationLevel | undefined
}

/** Rejects an unknown isolation level before a connection is acquired, so nothing can leak. */
export function assertTransactionIsolationLevel(isolationLevel: unknown): void {
  if (isolationLevel === undefined) return
  if (typeof isolationLevel !== 'string' || !Object.hasOwn(BEGIN_STATEMENTS, isolationLevel)) {
    throw new TypeError(
      `Unsupported transaction isolation level: ${JSON.stringify(isolationLevel)}`,
    )
  }
}

export type ControlExtras = Omit<ClientQueryTimingExtras, 'onQueryTiming' | 'queryTimeoutMs'>
type Control = (text: string, values?: QueryValues, extras?: ControlExtras) => Promise<unknown>

/**
 * Builds the statements that open a transaction. An isolation level is part of `BEGIN` itself, so
 * no separate `SET TRANSACTION` can fail after the transaction opens. If `BEGIN` fails, the timeout
 * setting behind it is harmless: `set_config(..., true)` lasts only for its own statement.
 */
export function transactionStartControls(
  control: Control,
  { statementTimeoutMs, isolationLevel }: TransactionStartOptions,
  extras: ControlExtras,
  settings: boolean,
): Array<() => Promise<unknown>> {
  const text = isolationLevel === undefined ? 'BEGIN' : BEGIN_STATEMENTS[isolationLevel]
  const begin = () => control(text, undefined, { ...extras, prepare: false })
  if (statementTimeoutMs === undefined || !settings) return [begin]
  const timeout = [`${statementTimeoutMs}ms`]
  return [begin, () => control("SELECT set_config('statement_timeout', $1, true)", timeout, extras)]
}

/**
 * Sends the opening statements and resolves once PostgreSQL has confirmed them; the caller must
 * discard the connection when this rejects.
 *
 * Never pipeline the transaction's first statement behind `BEGIN`. pg sends a Sync after each
 * pipelined query, so when `BEGIN` alone fails (a statement timeout or a cancel request),
 * PostgreSQL still runs the next statement, in autocommit, and a write commits.
 *
 * A pool can hand out a connection whose previous holder released it mid-transaction. PostgreSQL
 * answers a nested `BEGIN` with only a `25001` WARNING, so committing would also persist the
 * abandoned work. The notice arrives before `BEGIN`'s ReadyForQuery, so the listener has observed
 * it once the statements settle. Unlike `getTransactionStatus()`, this needs no extra round trip
 * and cannot read a stale status.
 *
 * Pass `pipeline: false` when the connection is about to receive queries from elsewhere, so pg's
 * own queue orders them behind these statements.
 */
export async function openTransaction(
  client: pg.PoolClient,
  controls: ReadonlyArray<() => Promise<unknown>>,
  pipeline: boolean,
): Promise<void> {
  let active = false
  const onNotice = (notice: { code?: string | undefined }) => {
    if (notice.code === ACTIVE_SQL_TRANSACTION) active = true
  }
  const flag = client as unknown as PipelineFlag
  const previous = flag.pipeline
  client.on('notice', onNotice)
  let settled: PromiseSettledResult<unknown>[]
  try {
    if (pipeline) flag.pipeline = true
    settled = await Promise.allSettled(controls.map((control) => control()))
  } finally {
    if (pipeline) flag.pipeline = previous
    client.off('notice', onNotice)
  }
  if (active) throw new Error(NESTED_BEGIN_MESSAGE)
  const failed = settled.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
}
