import type { PoolClient } from 'pg'
import { describe, expect, it, vi } from 'vitest'

import {
  createBoundedCursorApi,
  resolveCursorOptionsFromQueryOptions,
} from './bounded-cursor-api.mts'
import type { Psql } from './create-psql-types.mts'
import { allowUnannotatedQuery } from './prepared-statement-name.mts'
import type { QueryExecutor, TransactionQuery } from './types.mts'

const QUERY = '/* listIds */ SELECT id FROM accounts'

function setup() {
  const open = vi.fn<(...args: unknown[]) => void>()
  const onBeforeQuery = vi.fn<(input: unknown, values?: unknown) => void>()
  const psql = {
    async *createAsyncGeneratorFromCursor(...args: unknown[]) {
      open(...args)
      yield* []
    },
  } as unknown as Pick<Psql, 'createAsyncGeneratorFromCursor'>
  return { open, onBeforeQuery, api: createBoundedCursorApi(psql, { onBeforeQuery }) }
}

describe('createBoundedCursorApi', () => {
  it('passes an uncapped read through unchanged', async () => {
    const { open, onBeforeQuery, api } = setup()
    await expect(api.createAsyncGeneratorFromCursor(QUERY).next()).resolves.toEqual({
      done: true,
      value: { rowsRead: 0, hasMore: false },
    })
    expect(open).toHaveBeenCalledExactlyOnceWith(QUERY, undefined, {})
    expect(onBeforeQuery).toHaveBeenCalledExactlyOnceWith(QUERY, undefined)
  })

  it('reads one row past the cap, in batches no larger than that', async () => {
    const { open, onBeforeQuery, api } = setup()
    await api.createAsyncGeneratorFromCursor(QUERY, ['a'], { batchSize: 500, maxRows: 2 }).next()
    const [text, values, options] = open.mock.calls[0] ?? []
    expect(text).toMatch(/^\/\* listIds \*\/ .* LIMIT \$2$/s)
    expect(values).toEqual(['a', 3])
    expect(options).toEqual({ batchSize: 3 })
    expect(onBeforeQuery).toHaveBeenCalledExactlyOnceWith(text, values)
  })

  it('requires an annotation unless the caller opted that query out', async () => {
    const { open, api } = setup()
    await expect(
      api.createAsyncGeneratorFromCursor('SELECT 1', { maxRows: 1 }).next(),
    ).rejects.toThrow('must start with an annotation comment')
    await api
      .createAsyncGeneratorFromCursor(allowUnannotatedQuery('SELECT 1'), { maxRows: 1 })
      .next()
    expect(open).toHaveBeenCalledOnce()
    expect(open.mock.calls[0]?.[0]).toMatch(/^\/\* boundedCursor \*\//)
  })

  it.each([0, -1, 1.5, 1 + Number.EPSILON, Number.POSITIVE_INFINITY])(
    'rejects the bound %s',
    async (value) => {
      const { open, api } = setup()
      await expect(
        api.createAsyncGeneratorFromCursor(QUERY, { batchSize: value }).next(),
      ).rejects.toThrow('batchSize must be a positive safe integer')
      await expect(
        api.createAsyncGeneratorFromCursor(QUERY, { maxRows: value }).next(),
      ).rejects.toThrow('maxRows must be a positive safe integer')
      expect(open).not.toHaveBeenCalled()
    },
  )

  it('rejects a cap with no room for the extra row', async () => {
    const { api } = setup()
    await expect(
      api.createAsyncGeneratorFromCursor(QUERY, { maxRows: Number.MAX_SAFE_INTEGER }).next(),
    ).rejects.toThrow('maxRows must be a positive safe integer')
  })
})

describe('resolveCursorOptionsFromQueryOptions', () => {
  const client = {} as PoolClient
  const executor = (() => Promise.resolve({ rows: [] })) as unknown as QueryExecutor

  it('reads from the replica pool unless told otherwise', () => {
    expect(resolveCursorOptionsFromQueryOptions({}, 100)).toEqual({
      batchSize: 100,
      readOnly: true,
    })
    expect(resolveCursorOptionsFromQueryOptions({ readOnly: false }, 100)).toEqual({
      batchSize: 100,
      readOnly: false,
    })
  })

  it("stays on the caller's transaction or client", () => {
    const query = Object.assign(executor.bind(null), { client }) as TransactionQuery
    const expected = { batchSize: 50, readOnly: false, client }
    expect(resolveCursorOptionsFromQueryOptions({ query }, 50)).toEqual(expected)
    expect(resolveCursorOptionsFromQueryOptions({ client }, 50)).toEqual(expected)
  })

  it('rejects an executor that has no client', () => {
    expect(() => resolveCursorOptionsFromQueryOptions({ query: executor }, 50)).toThrow(
      'Cursor read requires query.client',
    )
  })
})
