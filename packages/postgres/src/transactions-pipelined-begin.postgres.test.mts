import pg from 'pg'
import { describe, expect, it } from 'vitest'

import { databaseUrl, withPsql } from './test-helpers.mts'

const MISSING = '/* missing */ SELECT * FROM definitely_missing_relation'

describe('BEGIN before the first statement', () => {
  it('never sends the first write when BEGIN is cancelled', async () => {
    const table = `cancelled_begin_${crypto.randomUUID().replaceAll('-', '')}`
    const pool = new pg.Pool({ connectionString: databaseUrl(), max: 1 })
    try {
      await withPsql(async (psql) => {
        await psql.write(`/* create */ CREATE TABLE ${table} (id int PRIMARY KEY)`)
        try {
          const client = await pool.connect()
          await client.query('SET statement_timeout = 10')
          const sent = makeBeginSlow(client)
          client.release()

          await expect(
            psql.withTransactionOptions({ client: pool }, (query) =>
              query(`/* insert */ INSERT INTO ${table} (id) VALUES (1)`),
            ),
          ).rejects.toMatchObject({ code: '57014' })
          // The table alone proves nothing if a slow INSERT is cancelled by the same timeout.
          expect(sent).toContain('/* withClientTransaction */ BEGIN')
          expect(sent.filter((text) => text.includes('INSERT INTO'))).toEqual([])
          await expect(psql.read(`/* ids */ SELECT id FROM ${table}`)).resolves.toMatchObject({
            rows: [],
          })
        } finally {
          await psql.write(`/* drop */ DROP TABLE ${table}`)
        }
      })
    } finally {
      await pool.end()
    }
  })

  it('surfaces the first statement error itself and commits nothing', async () => {
    await withPsql(async (psql) => {
      const table = `pipelined_${crypto.randomUUID().replaceAll('-', '')}`
      await psql.write(`/* create */ CREATE TABLE ${table} (id int PRIMARY KEY)`)
      try {
        await expect(psql.withTransaction((query) => query(MISSING))).rejects.toMatchObject({
          code: '42P01',
        })

        const transaction = await psql.beginTransaction()
        await expect(transaction(MISSING)).rejects.toMatchObject({ code: '42P01' })
        await expect(
          transaction(`/* insert */ INSERT INTO ${table} (id) VALUES (1)`),
        ).rejects.toMatchObject({ code: '42P01' })
        await expect(transaction.commit()).rejects.toMatchObject({ code: '42P01' })

        await psql.withTransaction(async (query) => {
          await query(`/* insert */ INSERT INTO ${table} (id) VALUES (2)`)
          await query(`/* insert */ INSERT INTO ${table} (id) VALUES (3)`)
        })
        const empty = await psql.beginTransaction()
        await empty.commit()
        await expect(
          psql.read(`/* ids */ SELECT id FROM ${table} ORDER BY id`),
        ).resolves.toMatchObject({ rows: [{ id: 2 }, { id: 3 }] })
      } finally {
        await psql.write(`/* drop */ DROP TABLE ${table}`)
      }
    })
  })

  it('applies the bounded statement timeout to the first statement', async () => {
    await withPsql(async (psql) => {
      await expect(
        psql.withBoundedTransaction(
          { connectionTimeoutMs: 1000, statementTimeoutMs: 50 },
          (query) => query('/* sleep */ SELECT pg_sleep(1)'),
        ),
      ).rejects.toMatchObject({ code: '57014' })
      await expect(
        psql.withBoundedTransaction(
          { connectionTimeoutMs: 1000, statementTimeoutMs: 5000 },
          (query) =>
            query<{ timeout: string }>(
              "/* timeout */ SELECT current_setting('statement_timeout') AS timeout",
            ),
        ),
      ).resolves.toMatchObject({ rows: [{ timeout: '5s' }] })
    })
  })

  it('pipelines BEGIN only with the bounded statement timeout', async () => {
    const timings: Array<{ annotation: string | null; pipelined?: boolean; batchSize?: number }> =
      []
    await withPsql(
      async (psql) => {
        await psql.withTransaction(async (query) => {
          await query('/* first */ SELECT 1')
          await query('/* second */ SELECT 2')
        })
        await psql.withBoundedTransaction(
          { connectionTimeoutMs: 1000, statementTimeoutMs: 5000 },
          (query) => query('/* bounded */ SELECT 3'),
        )
      },
      {
        onQueryTiming: ({ annotation, pipelined, batchSize }) =>
          timings.push({
            annotation,
            ...(pipelined === undefined ? {} : { pipelined }),
            ...(batchSize === undefined ? {} : { batchSize }),
          }),
      },
    )
    expect(timings).toEqual([
      { annotation: 'withClientTransaction' },
      { annotation: 'first' },
      { annotation: 'second' },
      { annotation: 'withClientTransaction' },
      { annotation: 'withBoundedTransaction', pipelined: true, batchSize: 2 },
      { annotation: 'withBoundedTransaction', pipelined: true, batchSize: 2 },
      { annotation: 'bounded' },
      { annotation: 'withBoundedTransaction' },
    ])
  })
})

describe('reading transaction.client before the first statement', () => {
  it('runs direct client work inside the transaction', async () => {
    await withPsql(async (psql) => {
      const table = `direct_${crypto.randomUUID().replaceAll('-', '')}`
      await psql.write(`/* create */ CREATE TABLE ${table} (id int PRIMARY KEY)`)
      try {
        const rolledBack = await psql.beginTransaction()
        await psql.query(`/* direct */ INSERT INTO ${table} (id) VALUES (1)`, {
          client: rolledBack.client,
        })
        await rolledBack.rollback()

        const committed = await psql.beginTransaction()
        const pending = committed(`/* queued */ INSERT INTO ${table} (id) VALUES (2)`)
        await committed.client.query(`/* direct */ INSERT INTO ${table} (id) VALUES (3)`)
        await pending
        await committed.commit()
        await expect(
          psql.read(`/* ids */ SELECT id FROM ${table} ORDER BY id`),
        ).resolves.toMatchObject({ rows: [{ id: 2 }, { id: 3 }] })
      } finally {
        await psql.write(`/* drop */ DROP TABLE ${table}`)
      }
    })
  })

  it('bounds direct client work with the statement timeout', async () => {
    await withPsql(async (psql) => {
      const transaction = await psql.beginBoundedTransaction({
        connectionTimeoutMs: 1000,
        // Control statements share this as their client-side timeout, so keep it above CI latency.
        statementTimeoutMs: 5000,
      })
      const { rows } = await transaction.client.query<{ timeout: string }>(
        "/* timeout */ SELECT current_setting('statement_timeout') AS timeout",
      )
      expect(rows).toEqual([{ timeout: '5s' }])
      await transaction.commit()
    })
  })
})

/**
 * PostgreSQL starts the statement timeout before it parses, so a long enough comment makes `BEGIN`
 * itself time out while an ordinary statement still finishes in time. Returns the text of every
 * statement sent to the client from here on, without the padding.
 */
function makeBeginSlow(client: pg.PoolClient): string[] {
  const sent: string[] = []
  const query = client.query.bind(client) as (config: pg.QueryConfig) => Promise<pg.QueryResult>
  const padding = `/* ${'*x '.repeat(20_000_000)} */`
  Object.assign(client, {
    query: (config: pg.QueryConfig) => {
      sent.push(config.text)
      return query(
        config.text.endsWith(' BEGIN') ? { ...config, text: `${padding} BEGIN` } : config,
      )
    },
  })
  return sent
}
