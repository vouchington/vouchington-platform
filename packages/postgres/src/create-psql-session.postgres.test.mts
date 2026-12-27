import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import sql from 'sql-template-strings'
import { afterEach, describe, expect, it } from 'vitest'

import { useIsolatedDatabase } from './test-helpers.mts'

const withPsql = useIsolatedDatabase()

describe('createPsql session hooks', () => {
  const dirs: string[] = []
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })))
  })

  it('runs migrations and writes on the advisory-lock client', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'vouchington-pg-session-'))
    dirs.push(folder)
    const table = `sess_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
    await writeFile(join(folder, `${table}.sql`), `CREATE TABLE ${table} (id integer PRIMARY KEY);`)
    await withPsql(async (psql) => {
      await psql.withMigrationSession(async (client) => {
        await psql.runMigrations(folder, { client, logger: { error() {}, log() {} } })
        await psql.write(`/* insert */ INSERT INTO ${table} (id) VALUES (1)`, { client })
      })
      await expect(
        psql.read(`/* count */ SELECT count(*)::int AS n FROM ${table}`),
      ).resolves.toMatchObject({ rows: [{ n: 1 }] })
      await psql.withMigrationSession(async () => undefined, {
        lockTimeoutMs: 5_000,
        statementTimeoutMs: 900_000,
      })
    })
  })

  it('applies injected env migration timeouts to the session', async () => {
    await withPsql(
      async (psql) => {
        await psql.withMigrationSession(async (client) => {
          const lock = await client.query<{ lock_timeout: string }>(
            '/* sessionLockTimeout */ SHOW lock_timeout',
          )
          expect(lock.rows[0]?.lock_timeout).toBe('2s')
        })
      },
      { env: { PG_MIGRATION_LOCK_TIMEOUT_MS: '2000' } },
    )
  })
  it('captures query, pipeline, and cursor inputs even when the hook throws', async () => {
    const captured: string[] = []
    await withPsql(
      async (psql) => {
        await psql.read('/* capturedRead */ SELECT 1')
        await psql.pipelineBatch(['/* capturedOk */ SELECT 1', '/* capturedPipe */ SELECT 2'])
        const rows: unknown[] = []
        const cursorSql = '/* capturedCursor */ SELECT $1::int AS id'
        for await (const row of psql.createAsyncGeneratorFromCursor(cursorSql, [7])) rows.push(row)
        expect(rows).toEqual([{ id: 7 }])
        await psql
          .createAsyncGeneratorFromCursor('/* neverOpened */ SELECT 1', {
            abortSignal: AbortSignal.abort(),
          })
          .next()
        expect(captured).toEqual([
          '/* capturedRead */ SELECT 1',
          '/* capturedOk */ SELECT 1',
          '/* capturedPipe */ SELECT 2',
          cursorSql,
        ])
      },
      {
        onBeforeQuery: (input) => {
          const text = typeof input === 'string' ? input : input.text
          captured.push(text)
          if (/capturedPipe|capturedCursor/.test(text)) throw new Error('capture boom')
        },
      },
    )
  })

  it('passes a cursor hook the text and the values that the cursor runs with', async () => {
    const captured: unknown[] = []
    await withPsql(
      async (psql) => {
        const statement = sql`/* cursorValues */ SELECT ${1}::int AS id`
        const rows: unknown[] = []
        for await (const row of psql.createAsyncGeneratorFromCursor(statement, [7])) rows.push(row)
        expect(rows).toEqual([{ id: 7 }])
      },
      { onBeforeQuery: (input, values) => void captured.push([input, values]) },
    )
    expect(captured).toEqual([['/* cursorValues */ SELECT $1::int AS id', [7]]])
  })
})
