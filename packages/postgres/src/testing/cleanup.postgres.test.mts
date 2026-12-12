import { expect, it, onTestFinished } from 'vitest'
import { useTestCluster } from './cluster-test-helpers.mts'
import {
  abortTestPostgresTransaction,
  createTestPostgresClientLoan,
  acquireTestPostgresAdvisoryLock,
  createTestPostgresMultiWait,
  observeTestPostgresQueryPools,
} from './index.mts'
const cluster = useTestCluster()
it.each(['throw', 'reject'])(
  'reports a completion hook failure through the query callback (%s)',
  async (mode) => {
    const pool = cluster.createPool(1)
    const error = new Error('completion failed')
    await expect(
      observeTestPostgresQueryPools(
        { pool },
        'SELECT 1',
        () =>
          new Promise<void>((resolve, reject) => {
            pool.query('SELECT 1', (err) => {
              if (err) reject(err)
              else resolve()
            })
          }),
        () => {
          if (mode === 'throw') throw error
          return Promise.reject(error)
        },
      ),
    ).rejects.toBe(error)
  },
)
it('keeps the session lock without committing abandoned writes', async () => {
  const pool = cluster.createPool(1)
  const client = await pool.connect()
  await client.query('CREATE TEMP TABLE abandoned (id int)')
  await client.query('BEGIN; INSERT INTO abandoned VALUES (1)')
  client.release()
  const lock = await acquireTestPostgresAdvisoryLock(pool, { namespace: 1, key: 2, timeout: '2s' })
  await lock.release()
  expect((await pool.query('SELECT * FROM abandoned')).rows).toEqual([])
})
it('releases the queue when cleanup registration throws', async () => {
  const pool = cluster.createPool(1)
  await expect(
    createTestPostgresMultiWait([pool], () => {
      throw new Error('registration failed')
    }),
  ).rejects.toThrow('registration failed')
  const owner = await createTestPostgresMultiWait([pool], onTestFinished)
  await owner[Symbol.asyncDispose]()
})
it('discards a loan in an aborted transaction without restoring settings', async () => {
  const pool = cluster.createPool(1)
  const client = await pool.connect()
  const loan = createTestPostgresClientLoan(
    client,
    { kind: 'advisory', tag: 'test', waiterMode: 'exclusive' },
    { serverVersionNum: { min: 0, max: Number.MAX_SAFE_INTEGER } },
  )
  await loan.ready
  await client.query('BEGIN')
  await abortTestPostgresTransaction(client)
  client.release(true)
  await expect(loan.dispose()).resolves.toBeUndefined()
  expect(pool.totalCount).toBe(0)
})
