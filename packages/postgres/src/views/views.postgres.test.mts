import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { loadSqlParserModule } from '../migration-runner/sql-statements.mts'
import { useIsolatedDatabase } from '../test-helpers.mts'
import type { QueryExecutor } from '../types.mts'
import {
  buildDropViewStatement,
  buildDropViewsStatement,
  extractViewDeclarations,
  runViews,
  uniqueViewDeclarations,
} from './index.mts'

const withPsql = useIsolatedDatabase()
const folders: string[] = []

beforeAll(loadSqlParserModule)
afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true })
})

function viewFolder(files: Record<string, string>): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'views-'))
  folders.push(folder)
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), sql)
  return folder
}

describe('extractViewDeclarations', () => {
  it('finds persistent views and materialized views, quoting only when required', () => {
    expect(
      extractViewDeclarations(`
        CREATE OR REPLACE VIEW public.a AS SELECT 1;
        CREATE MATERIALIZED VIEW IF NOT EXISTS "Mixed Case" AS SELECT 1;
        CREATE VIEW "user" AS SELECT 1;
        CREATE TEMP VIEW scratch AS SELECT 1;
        CREATE TABLE plain AS SELECT 1;
        CREATE INDEX a_idx ON plain (generate_series);
      `),
    ).toEqual([
      { type: 'view', name: '"public"."a"' },
      { type: 'materialized view', name: '"Mixed Case"' },
      { type: 'view', name: '"user"' },
    ])
  })

  it('ignores unparseable SQL and de-duplicates declarations', () => {
    expect(extractViewDeclarations('CREATE VIEW (')).toEqual([])
    expect(extractViewDeclarations('')).toEqual([])
    expect(extractViewDeclarations('-- only a comment')).toEqual([])
    const view = { type: 'view', name: 'a' } as const
    expect(uniqueViewDeclarations([view, view, { type: 'materialized view', name: 'a' }])).toEqual([
      view,
      { type: 'materialized view', name: 'a' },
    ])
  })
})

describe('buildDropViewsStatement', () => {
  it('returns null without declarations and an annotated DO block otherwise', () => {
    expect(buildDropViewsStatement([])).toBeNull()
    expect(buildDropViewStatement({ type: 'materialized view', name: 'mv' })).toBe(
      'DROP MATERIALIZED VIEW IF EXISTS mv;',
    )
    expect(buildDropViewsStatement([{ type: 'view', name: 'a' }])).toMatch(
      /^\/\* dropManagedViews \*\/ DO /u,
    )
  })
})

describe('runViews', () => {
  it('applies folder and generated sources in one filename order', async () => {
    const folder = viewFolder({
      '10-first.sql': "INSERT INTO view_source_order (name) VALUES ('first');",
      '30-third.sql': "INSERT INTO view_source_order (name) VALUES ('third');",
    })
    await withPsql(async (psql) => {
      await psql.write(`/* setup */ CREATE TABLE view_source_order (
        position integer GENERATED ALWAYS AS IDENTITY, name text NOT NULL
      )`)
      await runViews({
        folder,
        generated: [
          { name: '40-fourth.sql', sql: "INSERT INTO view_source_order (name) VALUES ('fourth');" },
          { name: '20-second.sql', sql: "INSERT INTO view_source_order (name) VALUES ('second');" },
        ],
        writer: psql.write,
      })
      const { rows } = await psql.write<{ name: string }>(
        '/* read */ SELECT name FROM view_source_order ORDER BY position',
      )
      expect(rows.map(({ name }) => name)).toEqual(['first', 'second', 'third', 'fourth'])
    })
  })

  it('retries a generated source after a later SQL file creates its dependency', async () => {
    const folder = viewFolder({ '20-base.sql': 'CREATE VIEW retry_base AS SELECT 42 AS id;' })
    const logger = { error: vi.fn(), log: vi.fn() }
    await withPsql(async (psql) => {
      await runViews({
        folder,
        generated: [
          {
            name: '10-dependent.sql',
            sql: 'CREATE VIEW retry_child AS SELECT id FROM retry_base;',
          },
        ],
        writer: psql.write,
        withTransaction: (handler) => psql.withTransaction(handler),
        logger,
      })
      const { rows } = await psql.write<{ id: number }>('/* read */ SELECT id FROM retry_child')
      expect(rows).toEqual([{ id: 42 }])
    })
    expect(logger.log.mock.calls).toEqual([
      ['View %s updated!', '20-base.sql'],
      ['View %s updated!', '10-dependent.sql'],
    ])
  })

  it('rolls back earlier statements in a failed generated source', async () => {
    const folder = viewFolder({ '10-committed.sql': 'CREATE VIEW committed_view AS SELECT 1;' })
    await withPsql(async (psql) => {
      await expect(
        runViews({
          folder,
          generated: [
            {
              name: '20-generated.sql',
              sql: 'CREATE VIEW rolled_back_view AS SELECT 1; CREATE VIEW broken_view AS SELECT * FROM missing_generated_dependency;',
            },
          ],
          writer: psql.write,
          withTransaction: (handler) => psql.withTransaction(handler),
          retryBlocked: false,
        }),
      ).rejects.toMatchObject({
        message: expect.stringMatching(/\nBlocked views: 20-generated\.sql$/u),
        cause: expect.objectContaining({ code: '42P01' }),
      })
      const { rows } = await psql.write<{ viewname: string }>(
        "/* read */ SELECT viewname FROM pg_views WHERE viewname IN ('committed_view', 'rolled_back_view', 'broken_view')",
      )
      expect(rows).toEqual([{ viewname: 'committed_view' }])
    })
  })

  it('restricts forced drops across folder and generated sources', async () => {
    const folder = viewFolder({ '10-base.sql': 'CREATE VIEW forced_base AS SELECT 1 AS id;' })
    const generated = [
      { name: '20-child.sql', sql: 'CREATE VIEW forced_child AS SELECT id FROM forced_base;' },
    ]
    await withPsql(async (psql) => {
      const options = { folder, generated, writer: psql.write }
      await runViews(options)
      await psql.write('/* setup */ CREATE VIEW forced_unmanaged AS SELECT id FROM forced_base')
      await expect(runViews({ ...options, forced: true })).rejects.toMatchObject({
        code: '2BP01',
        message:
          'Forced view teardown made no progress; blocked views: "forced_base"; unmanaged dependents: forced_unmanaged (depends on forced_base)',
      })
      const remaining = await psql.write<{ id: number }>(
        '/* read */ SELECT id FROM forced_child UNION ALL SELECT id FROM forced_unmanaged',
      )
      expect(remaining.rows).toEqual([{ id: 1 }, { id: 1 }])

      await psql.write('/* setup */ DROP VIEW forced_unmanaged')
      await runViews({ ...options, forced: true })
      const rebuilt = await psql.write<{ id: number }>('/* read */ SELECT id FROM forced_child')
      expect(rebuilt.rows).toEqual([{ id: 1 }])
    })
  })

  it('retries dependent views, rebuilds forcibly, and logs', async () => {
    const folder = viewFolder({
      'a_dependent.sql': 'CREATE OR REPLACE VIEW dependent AS SELECT id FROM base_view;',
      'b_base.sql': 'CREATE OR REPLACE VIEW base_view AS SELECT 1 AS id; /* trailing */',
      'ignored.txt': 'nope',
    })
    const logger = { error: vi.fn(), log: vi.fn() }
    await withPsql(async (psql) => {
      await runViews({ folder, writer: psql.write, logger })
      await runViews({ folder, writer: psql.write, forced: true, logger })
      const { rows } = await psql.write<{ id: number }>('/* read */ SELECT id FROM dependent')
      expect(rows).toEqual([{ id: 1 }])
    })
    expect(logger.log).toHaveBeenCalledWith('View %s updated!', 'a_dependent.sql')
    expect(logger.log).toHaveBeenCalledWith(
      'Forced view rebuild: dropped %d views before recreation',
      2,
    )
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('runs each file atomically so a retried file does not repeat committed statements', async () => {
    const folder = viewFolder({
      'a_two.sql':
        'CREATE VIEW first_v AS SELECT 1 AS id; CREATE VIEW second_v AS SELECT id FROM dep_v;',
      'b_dep.sql': 'CREATE VIEW dep_v AS SELECT 2 AS id;',
    })
    await withPsql(async (psql) => {
      await runViews({
        folder,
        writer: psql.write,
        withTransaction: (handler) => psql.withTransaction(handler),
      })
      const { rows } = await psql.write<{ id: number }>('/* read */ SELECT id FROM second_v')
      expect(rows).toEqual([{ id: 2 }])
    })
  })

  it('fails on the first blocked pass when retries are disabled, naming the files', async () => {
    const folder = viewFolder({
      'a_dependent.sql': 'CREATE VIEW dependent AS SELECT id FROM base_view;',
      'b_base.sql': 'CREATE VIEW base_view AS SELECT 1 AS id;',
    })
    await withPsql(async (psql) => {
      await expect(runViews({ folder, writer: psql.write, retryBlocked: false })).rejects.toThrow(
        'Blocked views: a_dependent.sql',
      )
    })
  })

  it('stops the pass at the first failure when retries are disabled', async () => {
    const folder = viewFolder({
      'a_broken.sql': 'CREATE VIEW broken AS SELECT * FROM missing_table;',
      'b_ok.sql': 'CREATE VIEW fine AS SELECT 1 AS id;',
    })
    await withPsql(async (psql) => {
      await expect(runViews({ folder, writer: psql.write, retryBlocked: false })).rejects.toThrow(
        'missing_table',
      )
      const { rows } = await psql.write<{ n: number }>(
        "/* read */ SELECT count(*)::int AS n FROM pg_views WHERE viewname = 'fine'",
      )
      expect(rows).toEqual([{ n: 0 }])
    })
  })

  it('drops an object whose relation kind changed since it was created', async () => {
    await withPsql(async (psql) => {
      await psql.write('/* setup */ CREATE MATERIALIZED VIEW was_matview AS SELECT 1 AS id')
      await psql.write('/* setup */ CREATE VIEW was_view AS SELECT 1 AS id')
      await psql.write(
        buildDropViewsStatement([
          { type: 'view', name: 'was_matview' },
          { type: 'materialized view', name: 'was_view' },
        ])!,
      )
      const { rows } = await psql.write<{ n: number }>(
        "/* read */ SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('was_matview', 'was_view')",
      )
      expect(rows).toEqual([{ n: 0 }])
    })
  })

  it('does nothing for an empty or missing folder, silently by default', async () => {
    const writer = vi.fn()
    await runViews({ folder: path.join(os.tmpdir(), 'does-not-exist-views'), writer })
    await runViews({ folder: viewFolder({}), writer, forced: true })
    expect(writer).not.toHaveBeenCalled()
  })

  it('throws the last error when no pass makes progress', async () => {
    const folder = viewFolder({
      'broken.sql': 'CREATE VIEW broken AS SELECT * FROM missing_table;',
    })
    const logger = { error: vi.fn(), log: vi.fn() }
    await withPsql(async (psql) => {
      await expect(runViews({ folder, writer: psql.write, logger })).rejects.toThrow(
        'missing_table',
      )
    })
    expect(logger.error).toHaveBeenCalledWith(
      'ERROR: view recreation made no progress; blocked views: %s',
      'broken.sql',
    )
  })

  it('stays silent without a logger, including when views are blocked', async () => {
    const folder = viewFolder({ 'x.sql': 'CREATE VIEW x AS SELECT 1;' })
    await runViews({ folder, writer: vi.fn() as never })
    await runViews({ folder, writer: vi.fn() as never, forced: true })
    const failing = vi.fn(async () => {
      throw new Error('blocked')
    }) as unknown as QueryExecutor
    await expect(runViews({ folder, writer: failing })).rejects.toThrow('blocked')
  })

  it('wraps non-Error failures', async () => {
    const folder = viewFolder({ 'x.sql': 'CREATE VIEW x AS SELECT 1;' })
    const writer = vi.fn(async () => {
      throw 'plain failure'
    }) as unknown as QueryExecutor
    await expect(runViews({ folder, writer })).rejects.toThrow(
      'View recreation made no progress for: x.sql',
    )
  })

  it('reports blocked views when forced teardown cannot drop a dependency', async () => {
    await withPsql(async (psql) => {
      await psql.write('/* setup */ CREATE VIEW outside_dependency AS SELECT 1 AS id')
      await psql.write('/* setup */ CREATE VIEW blocker AS SELECT id FROM outside_dependency')
      const dropAll = buildDropViewsStatement([{ type: 'view', name: 'outside_dependency' }])!
      await expect(psql.write(dropAll)).rejects.toThrow(
        'Forced view teardown made no progress; blocked views: outside_dependency; unmanaged dependents: blocker (depends on outside_dependency)',
      )
    })
  })

  it('names unmanaged dependents of blocked views without cascading to them', async () => {
    await withPsql(async (psql) => {
      await psql.write('/* setup */ CREATE VIEW base AS SELECT 1 AS id')
      await psql.write('/* setup */ CREATE VIEW managed_child AS SELECT id FROM base')
      await psql.write('/* setup */ CREATE VIEW orphan AS SELECT id FROM base')
      const dropAll = buildDropViewsStatement([
        { type: 'view', name: 'base' },
        { type: 'view', name: 'managed_child' },
        { type: 'view', name: 'missing_view' },
      ])!
      const error = await psql.write(dropAll).catch((err: unknown) => err)
      expect(error).toMatchObject({
        code: '2BP01',
        message:
          'Forced view teardown made no progress; blocked views: base; unmanaged dependents: orphan (depends on base)',
      })
      const remaining = await psql.write<{ relname: string }>(
        "/* check */ SELECT relname FROM pg_class WHERE relname IN ('base', 'managed_child', 'orphan') ORDER BY relname",
      )
      expect(remaining.rows.map((row) => row.relname)).toEqual(['base', 'managed_child', 'orphan'])
    })
  })
})
