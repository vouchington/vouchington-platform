import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { databaseUrl } from './test-helpers.mts'
import { isInTransaction } from './transaction-probe.mts'

describe('isInTransaction against PostgreSQL', () => {
  const pool = new pg.Pool({ connectionString: databaseUrl(), max: 1 })
  let client: pg.PoolClient
  const serverErrors: string[] = []
  const onError = (error: { code?: string }) => serverErrors.push(error.code ?? '')

  beforeAll(async () => {
    client = await pool.connect()
    // Every ERROR that PostgreSQL logs for this session also reaches the driver as a message.
    connectionOf(client).on('errorMessage', onError)
  })

  afterAll(async () => {
    connectionOf(client).off('errorMessage', onError)
    client.release(true)
    await pool.end()
  })

  it('reports an idle connection without raising a server error', async () => {
    serverErrors.length = 0
    await expect(isInTransaction(client)).resolves.toBe(false)
    expect(serverErrors).toEqual([])
  })

  it('reports an open transaction and leaves it open', async () => {
    await client.query('BEGIN')
    try {
      await expect(isInTransaction(client)).resolves.toBe(true)
      expect(client.getTransactionStatus()).toBe('T')
    } finally {
      await client.query('ROLLBACK')
    }
  })

  it('rejects an aborted transaction with 25P02 and raises no further server error', async () => {
    await client.query('BEGIN')
    try {
      await expect(client.query('SELECT 1 / 0')).rejects.toMatchObject({ code: '22012' })
      serverErrors.length = 0
      const probe = isInTransaction(client)
      await expect(probe).rejects.toBeInstanceOf(pg.DatabaseError)
      await expect(probe).rejects.toMatchObject({ code: '25P02' })
      expect(serverErrors).toEqual([])
    } finally {
      await client.query('ROLLBACK')
    }
  })

  it('reports no transaction in the catch right after a failed query', async () => {
    const answer = await client.query('SELECT 1 / 0').catch(() => isInTransaction(client))
    expect(answer).toBe(false)
  })

  // ReadyForQuery, which carries the status, can arrive in a later packet than the error. Holding
  // it for a turn reproduces that every time.
  it('sees the abort in a catch that runs before pg updates the status', async () => {
    await client.query('BEGIN')
    const restore = delayReadyForQuery(connectionOf(client))
    try {
      const probe = client.query('SELECT 1 / 0').catch(() => {
        expect(client.getTransactionStatus()).toBe('T')
        return isInTransaction(client)
      })
      await expect(probe).rejects.toMatchObject({ code: '25P02' })
    } finally {
      restore()
      await client.query('ROLLBACK')
    }
  })
})

function connectionOf(client: pg.PoolClient) {
  return (client as unknown as { connection: NodeJS.EventEmitter }).connection
}

function delayReadyForQuery(connection: NodeJS.EventEmitter): () => void {
  const listeners = connection.listeners('readyForQuery') as ((message: unknown) => void)[]
  const delayed = (message: unknown) =>
    setImmediate(() => {
      for (const listener of listeners) listener.call(connection, message)
    })
  connection.removeAllListeners('readyForQuery')
  connection.on('readyForQuery', delayed)
  return () => {
    connection.off('readyForQuery', delayed)
    for (const listener of listeners) connection.on('readyForQuery', listener)
  }
}
