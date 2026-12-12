import { describe, expect, it } from 'vitest'
import {
  extractSqlStatement,
  rejectQuery,
  withFailingTransactionQueryOptionsForTest,
  withForcedTransactionRollbackForTest,
  withRejectedPostgresQueryForTest,
  type ManagedSqlTransaction,
  type SqlQueryResult,
  type SqlStatementInput,
} from './index.mts'

function createFakeTransaction(
  onQuery?: (text: string, values: readonly unknown[]) => SqlQueryResult,
) {
  let committed = false
  let disposed = false
  const executor = (async (input: SqlStatementInput, values?: readonly unknown[]) => {
    const parsed = extractSqlStatement(input, values)
    return (
      onQuery?.(parsed.text, parsed.values) ?? {
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
        rows: [{ text: parsed.text, values: parsed.values }],
      }
    )
  }) as unknown as ManagedSqlTransaction & { committed: () => boolean; disposed: () => boolean }

  executor.commit = async () => {
    committed = true
  }
  executor[Symbol.asyncDispose] = async () => {
    disposed = true
  }
  executor.committed = () => committed
  executor.disposed = () => disposed
  return executor
}

describe('transaction interception helpers', () => {
  it('extracts statement text and values from strings and objects', () => {
    expect(extractSqlStatement('SELECT 1')).toEqual({ text: 'SELECT 1', values: [] })
    expect(extractSqlStatement('SELECT $1', ['a'])).toEqual({ text: 'SELECT $1', values: ['a'] })
    expect(extractSqlStatement({ text: 'SELECT 2' })).toEqual({ text: 'SELECT 2', values: [] })
    expect(extractSqlStatement({ text: 'SELECT $1', values: ['b'] })).toEqual({
      text: 'SELECT $1',
      values: ['b'],
    })
  })

  it('rejects matching queries on direct executors and inside transaction wrappers', async () => {
    const tx = createFakeTransaction()
    const wrappedString = rejectQuery(tx, (sql) => sql.includes('/* bad */'), 'boom')
    expect(() => wrappedString('/* bad */ SELECT 1')).toThrow('boom')
    await expect(wrappedString('/* ok */ SELECT 1')).resolves.toMatchObject({ rowCount: 1 })

    const customError = new Error('custom')
    const wrappedErr = rejectQuery(tx, (_sql, values) => values[0] === 'x', customError)
    expect(() => wrappedErr({ text: 'SELECT $1', values: ['x'] })).toThrow(customError)

    await expect(
      withRejectedPostgresQueryForTest(
        async () => createFakeTransaction(),
        (sql) => sql.includes('/* fail */'),
        'rejected tx query',
        async (query) => {
          await query('/* fail */ UPDATE t SET x = 1')
        },
      ),
    ).rejects.toThrow('rejected tx query')

    const rollbackTx = createFakeTransaction()
    await expect(
      withForcedTransactionRollbackForTest(
        async () => rollbackTx,
        async ({ query }) => {
          await query('SELECT 1')
        },
      ),
    ).rejects.toThrow('Injected transaction rollback for test')
    expect(rollbackTx.committed()).toBe(false)
    expect(rollbackTx.disposed()).toBe(true)

    const okTx = createFakeTransaction()
    await expect(
      withFailingTransactionQueryOptionsForTest(
        async () => okTx,
        'my:step',
        async ({ query }) => {
          await query('/* other */ SELECT 1')
          return 'ok'
        },
      ),
    ).resolves.toBe('ok')
    expect(okTx.committed()).toBe(true)

    await expect(
      withFailingTransactionQueryOptionsForTest(
        async () => createFakeTransaction(),
        'my:step',
        async ({ query }) => {
          await query('/* my:step */ UPDATE t SET x = 1')
        },
      ),
    ).rejects.toThrow('Injected query failure for my:step')
  })
})
