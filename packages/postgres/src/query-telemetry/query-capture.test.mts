import sql from 'sql-template-strings'
import { describe, expect, it, vi } from 'vitest'

import { allowUnannotatedQuery } from '../prepared-statement-name.mts'
import type { QueryExecutor, QueryInput } from '../types.mts'
import type { QueryCompletion } from './completion-audience.mts'
import { createQueryCapture } from './query-capture.mts'

const queryResult = { command: 'SELECT', rowCount: 1, oid: 0, fields: [], rows: [] }
const execute: QueryExecutor = () => Promise.resolve(queryResult) as never

const texts = (queries: readonly { text: string }[]) => queries.map((query) => query.text)

/** Values whose iterator throws, so they cannot be copied. */
function uncopyableValues(reason: Error): unknown[] {
  return new Proxy([1], {
    get(target, property, receiver): unknown {
      if (property === Symbol.iterator) throw reason
      return Reflect.get(target, property, receiver)
    },
  })
}

function inputWithUnreadableText(reason: Error): QueryInput {
  return new Proxy(sql`SELECT ${1}`, {
    get(target, property, receiver): unknown {
      if (property === 'text') throw reason
      return Reflect.get(target, property, receiver)
    },
  })
}

describe('process-wide query capture', () => {
  it('reads no query until it is enabled', () => {
    const capture = createQueryCapture()
    capture.captureQuery(inputWithUnreadableText(new Error('read')))
    expect(capture.getQueries()).toEqual([])
  })

  it('records strings and statements, and ignores input without text', () => {
    const capture = createQueryCapture()
    capture.enable()
    capture.captureQuery('/* a */ SELECT $1', [1])
    capture.captureQuery('/* b */ SELECT 1')
    capture.captureQuery(sql`/* c */ SELECT ${2}`)
    capture.captureQuery({ text: '/* d */ SELECT 1' } as never)
    capture.captureQuery({} as never)
    expect(capture.getQueries()).toEqual([
      { text: '/* a */ SELECT $1', values: [1], timestamp: expect.any(Number) },
      { text: '/* b */ SELECT 1', values: [], timestamp: expect.any(Number) },
      { text: '/* c */ SELECT $1', values: [2], timestamp: expect.any(Number) },
      { text: '/* d */ SELECT 1', values: [], timestamp: expect.any(Number) },
    ])
  })

  it('records the values an opted-out statement runs with', () => {
    const capture = createQueryCapture()
    capture.enable()
    capture.captureQuery(allowUnannotatedQuery('SELECT $1::int'), [8])
    expect(capture.getQueries()).toMatchObject([{ text: 'SELECT $1::int', values: [8] }])
  })

  it('keeps its queries when disabled, and drops them when cleared or enabled again', () => {
    const capture = createQueryCapture()
    capture.enable()
    capture.captureQuery('SELECT 1')
    const snapshot = capture.getQueries()
    capture.captureQuery('SELECT 2')
    capture.disable()
    capture.captureQuery('SELECT 3')
    expect(texts(snapshot)).toEqual(['SELECT 1'])
    expect(texts(capture.getQueries())).toEqual(['SELECT 1', 'SELECT 2'])
    capture.clear()
    expect(capture.getQueries()).toEqual([])
    capture.enable()
    capture.captureQuery('SELECT 4')
    capture.enable()
    expect(capture.getQueries()).toEqual([])
  })

  it('records a query once when two hooks see it', () => {
    const capture = createQueryCapture()
    const nested = () =>
      capture.runWithSingleQueryCapture(() => {
        capture.captureQuery('wrapper')
        capture.captureQuery('pool')
        return 'result'
      })
    expect(nested()).toBe('result')
    capture.enable()
    expect(nested()).toBe('result')
    nested()
    expect(texts(capture.getQueries())).toEqual(['wrapper', 'wrapper'])
  })
})

describe('runWithCapturedQueries', () => {
  it('takes the queries of its own async context from the process-wide capture', async () => {
    const capture = createQueryCapture()
    capture.enable()
    const released = Promise.withResolvers<void>()
    const sibling = released.promise.then(() => capture.captureQuery('sibling'))
    const { queries } = await capture.runWithCapturedQueries(async () => {
      released.resolve()
      await sibling
      capture.captureQuery('inside')
    })
    expect(texts(queries)).toEqual(['inside'])
    expect(texts(capture.getQueries())).toEqual(['sibling'])
  })

  it('separates concurrent captures', async () => {
    const capture = createQueryCapture()
    const run = (name: string) =>
      capture.runWithCapturedQueries(async () => {
        capture.captureQuery(`${name} 1`)
        await new Promise((resolve) => setImmediate(resolve))
        capture.captureQuery(`${name} 2`)
      })
    const [left, right] = await Promise.all([run('left'), run('right')])
    expect(texts(left.queries)).toEqual(['left 1', 'left 2'])
    expect(texts(right.queries)).toEqual(['right 1', 'right 2'])
  })

  it('leaves work from an earlier capture out of the next one', async () => {
    const capture = createQueryCapture()
    const released = Promise.withResolvers<void>()
    let leftover = Promise.resolve()
    const earlier = await capture.runWithCapturedQueries(async () => {
      leftover = released.promise.then(() => capture.captureQuery('leftover'))
    })
    const later = await capture.runWithCapturedQueries(async () => {
      capture.captureQuery('inside')
      released.resolve()
      await leftover
    })
    expect(earlier.queries).toEqual([])
    expect(texts(later.queries)).toEqual(['inside'])
  })

  it.each(['resolves', 'rejects'])('stops recording when its handler %s', async (outcome) => {
    const capture = createQueryCapture()
    capture.enable()
    const released = Promise.withResolvers<void>()
    let leftover = Promise.resolve()
    const captured = capture.runWithCapturedQueries(async () => {
      leftover = released.promise.then(() =>
        capture.captureQuery(inputWithUnreadableText(new Error('read after the end'))),
      )
      if (outcome === 'rejects') throw new Error('handler failed')
    })
    await expect(captured)[outcome as 'resolves'].toBeDefined()
    released.resolve()
    await expect(leftover).resolves.toBeUndefined()
    expect(capture.getQueries()).toEqual([])
  })

  it('records the query of a nested query method as well', async () => {
    const capture = createQueryCapture()
    const { queries } = await capture.runWithCapturedQueries(async () =>
      capture.runWithSingleQueryCapture(() => {
        capture.captureQuery('outer')
        capture.runWithSingleQueryCapture(() => capture.captureQuery('nested'))
      }),
    )
    expect(texts(queries)).toEqual(['outer', 'nested'])
  })

  it('lets the second hook record a query that the first could not read', async () => {
    const capture = createQueryCapture()
    const { queries } = await capture.runWithCapturedQueries(async () =>
      capture.runWithSingleQueryCapture(() => {
        capture.captureQuery(inputWithUnreadableText(new Error('read')))
        capture.captureQuery('pool')
      }),
    )
    expect(texts(queries)).toEqual(['pool'])
  })

  it('records in a capture that starts inside a query method', async () => {
    const capture = createQueryCapture()
    capture.enable()
    const { queries } = await capture.runWithSingleQueryCapture(() => {
      capture.captureQuery('outside')
      return capture.runWithCapturedQueries(async () => capture.captureQuery('inside'))
    })
    expect(texts(queries)).toEqual(['inside'])
    expect(texts(capture.getQueries())).toEqual(['outside'])
  })

  it('records a query once when two hooks see it', async () => {
    const capture = createQueryCapture()
    const { queries } = await capture.runWithCapturedQueries(async () =>
      capture.runWithSingleQueryCapture(() => {
        capture.captureQuery('wrapper')
        capture.captureQuery('pool')
      }),
    )
    expect(texts(queries)).toEqual(['wrapper'])
  })

  it('reports and leaves out a query whose values cannot be copied', async () => {
    const reason = new Error('copy failed')
    const reportError = vi.fn<(error: Error) => void>()
    const capture = createQueryCapture({ reportError })
    const { queries, completionDrain } = await capture.runWithCapturedQueries(async () => {
      capture.captureQuery('broken', uncopyableValues(reason))
      capture.captureQuery('kept', [1])
    })
    expect(texts(queries)).toEqual(['kept'])
    expect(await completionDrain).toEqual([{ name: 'Error', message: 'copy failed' }])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cause: reason }))
  })
})

describe('captureTransactionQuery', () => {
  it('wraps once and keeps the promise, the properties, and the original executor', async () => {
    const capture = createQueryCapture()
    const commit = () => Promise.resolve()
    const pending = execute('SELECT 1')
    const original = Object.assign(() => pending, { commit }) as unknown as QueryExecutor & {
      commit: typeof commit
    }
    const query = capture.captureTransactionQuery(original)
    expect(capture.captureTransactionQuery(query)).toBe(query)
    expect(query.commit).toBe(commit)

    const events: QueryCompletion[] = []
    const values = ['owned']
    const captured = await capture.runWithCapturedQueries(async (context) => {
      context.subscribe((event) => void events.push(event))
      const returned = query('SELECT $1', values)
      values[0] = 'changed'
      expect(returned).toBe(pending)
      expect(await returned).toBe(queryResult)
      return 'done'
    })
    expect(captured.result).toBe('done')
    expect(captured.queries).toMatchObject([{ text: 'SELECT $1', values: ['owned'] }])
    expect(captured.completedTransactions).toEqual([
      { text: 'SELECT $1', values: ['owned'], status: 'fulfilled' },
    ])
    expect(events).toEqual([
      {
        text: 'SELECT $1',
        values: ['owned'],
        executor: original,
        promise: pending,
        status: 'fulfilled',
      },
    ])
  })

  it('returns before an unfinished query settles', async () => {
    const capture = createQueryCapture()
    const gate = Promise.withResolvers<never>()
    const listener = vi.fn<(event: QueryCompletion) => void>()
    const captured = await capture.runWithCapturedQueries(async (context) => {
      context.subscribe(listener)
      void capture.captureTransactionQuery((() => gate.promise) as QueryExecutor)('SELECT 1')
    })
    gate.resolve(queryResult as never)
    expect(await captured.completionDrain).toEqual([])
    expect(captured.completedTransactions).toEqual([])
    expect(listener).not.toHaveBeenCalled()
  })

  it('still runs a query it cannot read inside a scoped capture', async () => {
    const capture = createQueryCapture()
    const run = vi.fn(execute)
    const captured = await capture.runWithCapturedQueries(() =>
      capture.captureTransactionQuery(run as QueryExecutor)(
        inputWithUnreadableText(new Error('unreadable text')),
      ),
    )
    expect(run).toHaveBeenCalledTimes(1)
    expect(captured.result).toBe(queryResult)
    expect(captured.queries).toEqual([])
    expect(await captured.completionDrain).toContainEqual({
      name: 'Error',
      message: 'unreadable text',
    })
  })

  it('throws instead of running a query it cannot read in the process-wide capture', () => {
    const capture = createQueryCapture()
    const run = vi.fn(execute)
    const reason = new Error('unreadable text')
    capture.enable()
    expect(() =>
      capture.captureTransactionQuery(run as QueryExecutor)(inputWithUnreadableText(reason)),
    ).toThrow(reason)
    expect(run).not.toHaveBeenCalled()
  })
})
