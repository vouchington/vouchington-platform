import sql from 'sql-template-strings'
import { describe, expect, it, vi } from 'vitest'

import { createBoundedCursorApi } from './bounded-cursor-api.mts'
import { useIsolatedDatabase } from './test-helpers.mts'

const withPsql = useIsolatedDatabase()
const SERIES = '/* listSeries */ SELECT id FROM generate_series(1, $1::int) AS id ORDER BY id'
const series = (count: number) =>
  sql`/* listSeries */ SELECT id FROM generate_series(1, ${count}::int) AS id ORDER BY id`

interface SeriesRow {
  id: number
}

describe('createBoundedCursorApi', () => {
  it('stops at the row cap and reports that rows remain', async () => {
    await withPsql(async (psql) => {
      const { createAsyncGeneratorFromCursor } = createBoundedCursorApi(psql)
      const onComplete = vi.fn<(result: unknown) => void>()
      const rows: number[] = []
      for await (const row of createAsyncGeneratorFromCursor<SeriesRow>(series(5), {
        batchSize: 1,
        maxRows: 2,
        onComplete,
      })) {
        rows.push(row.id)
      }
      expect(rows).toEqual([1, 2])
      expect(onComplete).toHaveBeenCalledExactlyOnceWith({
        rowsRead: 2,
        hasMore: true,
        lastRow: { id: 2 },
      })
    })
  })

  it('reports a drained read when the result has exactly as many rows as the cap', async () => {
    await withPsql(async (psql) => {
      const read = createBoundedCursorApi(psql).createAsyncGeneratorFromCursor<SeriesRow>(
        SERIES,
        [2],
        { maxRows: 2 },
      )
      await expect(read.next()).resolves.toEqual({ done: false, value: { id: 1 } })
      await expect(read.next()).resolves.toEqual({ done: false, value: { id: 2 } })
      await expect(read.next()).resolves.toEqual({
        done: true,
        value: { rowsRead: 2, hasMore: false, lastRow: { id: 2 } },
      })
    })
  })

  it('caps SQL that ends with a semicolon or a line comment', async () => {
    await withPsql(async (psql) => {
      const { createAsyncGeneratorFromCursor } = createBoundedCursorApi(psql)
      for (const suffix of [';\n', ' -- newest first']) {
        const read = createAsyncGeneratorFromCursor<SeriesRow>(
          `/* listOne */ SELECT 1 AS id${suffix}`,
          { maxRows: 1 },
        )
        await expect(read.next()).resolves.toEqual({ done: false, value: { id: 1 } })
        await read.return({ rowsRead: 1, hasMore: false })
      }
    })
  })

  it('releases its connection after an early stop, capped or not', async () => {
    await withPsql(async (psql) => {
      const { createAsyncGeneratorFromCursor } = createBoundedCursorApi(psql)
      for (const bounds of [{ maxRows: 3 }, {}]) {
        const onComplete = vi.fn<(result: unknown) => void>()
        for await (const row of createAsyncGeneratorFromCursor<SeriesRow>(series(5), {
          ...bounds,
          onComplete,
        })) {
          expect(row.id).toBe(1)
          break
        }
        expect(onComplete).toHaveBeenCalledExactlyOnceWith({
          rowsRead: 1,
          hasMore: true,
          lastRow: { id: 1 },
        })
      }
      expect(psql.readPool.idleCount).toBe(psql.readPool.totalCount)
    })
  })

  it('reports that rows may remain when the read is aborted', async () => {
    await withPsql(async (psql) => {
      const { createAsyncGeneratorFromCursor } = createBoundedCursorApi(psql)
      const before = createAsyncGeneratorFromCursor(series(5), {
        abortSignal: AbortSignal.abort(),
      })
      await expect(before.next()).resolves.toEqual({
        done: true,
        value: { rowsRead: 0, hasMore: true },
      })

      const controller = new AbortController()
      const onComplete = vi.fn<(result: unknown) => void>()
      for await (const row of createAsyncGeneratorFromCursor<SeriesRow>(series(5), {
        batchSize: 2,
        abortSignal: controller.signal,
        onComplete,
      })) {
        if (row.id === 2) controller.abort()
      }
      expect(onComplete).toHaveBeenCalledExactlyOnceWith({
        rowsRead: 2,
        hasMore: true,
        lastRow: { id: 2 },
      })
    })
  })

  it('reports a drained read when an abort signal never fires', async () => {
    await withPsql(async (psql) => {
      const read = createBoundedCursorApi(psql).createAsyncGeneratorFromCursor(series(0), {
        abortSignal: new AbortController().signal,
      })
      await expect(read.next()).resolves.toEqual({
        done: true,
        value: { rowsRead: 0, hasMore: false },
      })
    })
  })

  it('reports completion and rethrows when the query fails', async () => {
    await withPsql(async (psql) => {
      const onComplete = vi.fn<(result: unknown) => void>()
      const read = createBoundedCursorApi(psql).createAsyncGeneratorFromCursor(
        '/* readMissing */ SELECT * FROM missing_table',
        { maxRows: 1, onComplete },
      )
      await expect(read.next()).rejects.toThrow('missing_table')
      expect(onComplete).toHaveBeenCalledExactlyOnceWith({ rowsRead: 0, hasMore: true })
    })
  })
})
