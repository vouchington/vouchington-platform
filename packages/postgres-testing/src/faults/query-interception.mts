import {
  extractSqlStatement,
  type ManagedSqlTransaction,
  type SqlQueryResult,
  type SqlStatementInput,
  type TransactionBeginTarget,
} from '@vouchington/postgres/testing'
import { addMethodLayer } from './method-layers.mts'

export type PoolQueryMethod = (
  input: SqlStatementInput,
  ...rest: unknown[]
) => Promise<SqlQueryResult>

export interface ReadQueryTarget {
  read: PoolQueryMethod
}

export interface WriteQueryTarget {
  write: PoolQueryMethod
}

function layerQueries(
  target: object,
  method: 'read' | 'write',
  layer: (
    next: () => Promise<SqlQueryResult>,
    ...args: Parameters<PoolQueryMethod>
  ) => Promise<SqlQueryResult>,
): () => void {
  return addMethodLayer<Parameters<PoolQueryMethod>, Promise<SqlQueryResult>>(
    target,
    method,
    (next, args) => layer(next, ...args),
  )
}

/** Reject matching pool reads outside caller-owned transactions; returns the restore. */
export function rejectPostgresReadForTest(
  target: ReadQueryTarget,
  marker: string,
  error: unknown,
  onRejected: (values: readonly unknown[]) => void = () => {},
  matchesValues: (values: readonly unknown[]) => boolean = () => true,
): () => void {
  return layerQueries(target, 'read', (next, query, ...rest) => {
    const { text, values } = extractSqlStatement(
      query,
      Array.isArray(rest[0]) ? (rest[0] as readonly unknown[]) : undefined,
    )
    if (!text.includes(marker) || !matchesValues(values)) {
      return next()
    }
    onRejected(values)
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- Callers inject non-Error rejection values on purpose.
    return Promise.reject(error)
  })
}

/** Reject matching pool writes outside caller-owned transactions; returns the restore. */
export function rejectPostgresWriteForTest(
  target: WriteQueryTarget,
  marker: string,
  error: unknown,
  matchesValues: (values: readonly unknown[]) => boolean = () => true,
): () => void {
  return layerQueries(target, 'write', (next, query, ...rest) => {
    const { text, values } = extractSqlStatement(
      query,
      Array.isArray(rest[0]) ? (rest[0] as readonly unknown[]) : undefined,
    )
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- Callers inject non-Error rejection values on purpose.
    if (text.includes(marker) && matchesValues(values)) return Promise.reject(error)
    return next()
  })
}

/** Reject the next `beginTransaction()` call, then run normally; returns the restore. */
export function rejectNextPostgresTransactionForTest<
  Tx extends ManagedSqlTransaction,
  Options = unknown,
>(target: TransactionBeginTarget<Tx, Options>, error: Error): () => void {
  let rejected = false
  return addMethodLayer<[Options?], Promise<Tx>>(target, 'beginTransaction', (next) => {
    if (rejected) return next()
    rejected = true
    return Promise.reject(error)
  })
}

/** Answer matching pool reads in order; exhausted or undefined answers run for real. */
export function answerPostgresReadsForTest(
  target: ReadQueryTarget,
  marker: string,
  answers: ReadonlyArray<Record<string, unknown>[] | undefined>,
): () => void {
  let calls = 0
  return layerQueries(target, 'read', (next, query) => {
    const { text } = extractSqlStatement(query)
    if (!text.includes(marker)) return next()
    const rows = answers[calls++]
    if (!rows) return next()
    return Promise.resolve({ command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows })
  })
}

/** Answer matching pool writes in order; exhausted or undefined answers run for real. */
export function answerPostgresWritesForTest(
  target: WriteQueryTarget,
  marker: string,
  answers: ReadonlyArray<Record<string, unknown>[] | undefined>,
): () => void {
  let calls = 0
  return layerQueries(target, 'write', (next, query) => {
    const { text } = extractSqlStatement(query)
    if (!text.includes(marker)) return next()
    const rows = answers[calls++]
    if (!rows) return next()
    return Promise.resolve({ command: 'UPDATE', rowCount: rows.length, oid: 0, fields: [], rows })
  })
}

/**
 * Run each pool write for real, then await `after` with its statement, values, and result. The
 * write resolves only after `after` settles, and a rejected `after` rejects the write.
 */
export function runAfterPostgresWriteForTest(
  target: WriteQueryTarget,
  after: (
    statement: string,
    values: readonly unknown[],
    result: { rowCount: number | null; rows: readonly Record<string, unknown>[] },
  ) => void | Promise<void>,
): () => void {
  return layerQueries(target, 'write', async (next, query, ...rest) => {
    const result = await next()
    const { text, values } = extractSqlStatement(
      query,
      Array.isArray(rest[0]) ? (rest[0] as readonly unknown[]) : undefined,
    )
    await after(text, values, result)
    return result
  })
}

/** Record each pool write whose SQL text contains `marker` while still executing it. */
export function observePostgresWritesForTest(
  target: WriteQueryTarget,
  marker: string,
): { writes: Promise<SqlQueryResult>[]; restore(): void } {
  const writes: Promise<SqlQueryResult>[] = []
  const restore = layerQueries(target, 'write', (next, query) => {
    const result = next()
    const { text } = extractSqlStatement(query)
    if (text.includes(marker)) writes.push(result)
    return result
  })
  return { writes, restore }
}
