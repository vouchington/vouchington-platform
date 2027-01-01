import pg from 'pg'

/**
 * Reports whether a caller-supplied connection already has a transaction open.
 *
 * Only the borrowed paths need to ask: a connection this package acquires from a
 * pool is idle by construction. The question costs one round trip, an empty
 * query, which PostgreSQL accepts in every transaction state without logging an
 * error. An aborted transaction throws `25P02`.
 */
export async function isInTransaction(client: pg.PoolClient): Promise<boolean> {
  // The status is current only because this query succeeds first. pg rejects a failed query
  // before it reads the ReadyForQuery that carries the new status, but resolves a successful one
  // after it (pg 8.23.1, lib/client.js), so never read the status without this query.
  await client.query('')
  const status = client.getTransactionStatus()
  if (status === 'I') return false
  if (status === 'T') return true
  if (status === 'E') throw abortedTransactionError()
  throw new Error(`Unknown PostgreSQL transaction status: ${String(status)}`)
}

/** The error PostgreSQL gives any other statement in an aborted transaction. */
function abortedTransactionError(): pg.DatabaseError {
  const message = 'current transaction is aborted, commands ignored until end of transaction block'
  return Object.assign(new pg.DatabaseError(message, message.length, 'error'), {
    severity: 'ERROR',
    code: '25P02',
  })
}
