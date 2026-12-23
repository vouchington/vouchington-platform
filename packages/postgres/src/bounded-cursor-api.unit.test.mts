import type { PoolClient } from 'pg'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import {
  type BoundedCursorOptions,
  createBoundedCursorApi,
  resolveCursorOptionsFromQueryOptions,
} from './bounded-cursor-api.mts'
import type { Psql } from './create-psql-types.mts'
import { allowUnannotatedQuery } from './prepared-statement-name.mts'
import type { QueryExecutor, TransactionQuery } from './types.mts'

const QUERY = '/* listIds */ SELECT id FROM accounts'

function setup() {
  const open = vi.fn<(...args: unknown[]) => void>()
  const psql = {
    async *createAsyncGeneratorFromCursor(...args: unknown[]) {
      open(...args)
      yield* []
    },
  } as unknown as Pick<Psql, 'createAsyncGeneratorFromCursor'>
  return { open, api: createBoundedCursorApi(psql) }
}

describe('createBoundedCursorApi', () => {
  it('passes an uncapped read through unchanged', async () => {
    const { open, api } = setup()
    await expect(api.createAsyncGeneratorFromCursor(QUERY).next()).resolves.toEqual({
      done: true,
      value: { rowsRead: 0, hasMore: false },
    })
    expect(open).toHaveBeenCalledExactlyOnceWith(QUERY, undefined, {})
  })

  it('reads one row past the cap, in batches no larger than that', async () => {
    const { open, api } = setup()
    await api.createAsyncGeneratorFromCursor(QUERY, ['a'], { batchSize: 500, maxRows: 2 }).next()
    const [text, values, options] = open.mock.calls[0] ?? []
    expect(text).toMatch(/^\/\* listIds \*\/ .* LIMIT \$2$/s)
    expect(values).toEqual(['a', 3])
    expect(options).toEqual({ batchSize: 3 })
  })

  it('keeps the default batch size under a larger cap', async () => {
    const { open, api } = setup()
    await api.createAsyncGeneratorFromCursor(QUERY, { maxRows: 50_000 }).next()
    expect(open.mock.calls[0]?.[2]).toEqual({ batchSize: 1000 })
  })

  it('does not accept a query executor, which a cursor would ignore', () => {
    expectTypeOf<BoundedCursorOptions<unknown>['query']>().toEqualTypeOf<undefined>()
  })

  it('passes on an error thrown by the completion callback', async () => {
    const { api } = setup()
    const onComplete = () => {
      throw new Error('callback failed')
    }
    await expect(api.createAsyncGeneratorFromCursor(QUERY, { onComplete }).next()).rejects.toThrow(
      'callback failed',
    )
  })

  it('keeps the read error when the completion callback also throws', async () => {
    const callbackError = new Error('callback failed')
    const onComplete = () => {
      throw callbackError
    }
    const failWith = (readError: unknown) => {
      const { api, open } = setup()
      open.mockImplementation(() => {
        throw readError
      })
      return api.createAsyncGeneratorFromCursor(QUERY, { onComplete }).next()
    }
    const readError = new Error('read failed')
    await expect(failWith(readError)).rejects.toBe(readError)
    expect(readError.cause).toBe(callbackError)
    await expect(failWith('read failed')).rejects.toBe('read failed')

    const cause = new Error('connection lost')
    const wrapped = new Error('read failed', { cause })
    await expect(failWith(wrapped)).rejects.toBe(wrapped)
    expect(wrapped.cause).toBe(cause)
  })

  it('requires an annotation unless the caller opted that query out', async () => {
    const { open, api } = setup()
    const onComplete = vi.fn<() => void>()
    for (const options of [{ onComplete }, { onComplete, maxRows: 1 }]) {
      await expect(api.createAsyncGeneratorFromCursor('SELECT 1', options).next()).rejects.toThrow(
        'must start with an annotation comment',
      )
    }
    expect(onComplete).not.toHaveBeenCalled()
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
