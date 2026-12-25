import { describe, expect, it } from 'vitest'

import {
  createFinishedJobReactivation,
  type ReactivatingEnqueueOptions,
} from './finished-job-reactivation.mts'

type Input = { id?: string; note?: string }
type Overrides = Partial<ReactivatingEnqueueOptions<Input, { id: string }>>
type StoredJob = {
  state: string
  data?: string | Uint8Array | null
  retried?: boolean
  unreadable?: boolean
}

/** A queue whose stored records block an add of the same id, as GlideMQ's do. */
function openStore(
  records: Record<string, StoredJob>,
  { closeError, ...options }: { prefix?: string; closeError?: Error } = {},
) {
  const stored = new Map(Object.entries(records))
  const log: string[] = []
  const adds: Input[][] = []
  const idOf = (key: string) => key.slice(key.indexOf(':job:') + 5)
  const enqueue = createFinishedJobReactivation({
    ...options,
    openClient: () => {
      log.push('open')
      return {
        client: {
          watch: async ([key]) => log.push(`watch ${key}`),
          unwatch: async () => log.push('unwatch'),
          hget: async (key, field) => {
            if (stored.get(idOf(key))?.unreadable) throw new Error('connection lost')
            if (field === 'data') log.push(`read ${idOf(key)}`)
            return stored.get(idOf(key))?.[field as 'state' | 'data'] ?? null
          },
          removeJob: async (_keys, [id]) => {
            if (stored.get(id!)!.retried) return null
            stored.delete(id!)
            return [1]
          },
        },
        close: async () => {
          log.push('close')
          if (closeError) throw closeError
        },
      }
    },
  })
  const enqueueBulk = async (inputs: Input[]) => {
    adds.push(inputs)
    return inputs.flatMap(({ id }) =>
      id !== undefined && stored.has(id) ? [] : [{ id: id ?? '' }],
    )
  }
  const run = (inputs: Input[], overrides: Overrides = {}) =>
    enqueue({ queue: { name: 'mail' }, inputs, jobIdOf: ({ id }) => id, enqueueBulk, ...overrides })
  return { run, stored, log, adds }
}

describe('createFinishedJobReactivation', () => {
  it('opens no client when every input was added', async () => {
    const { run, log } = openStore({})
    expect(await run([{ id: 'new' }])).toEqual([{ id: 'new' }])
    expect(log).toEqual([])
  })

  it('adds finished and missing ids again and leaves live jobs alone', async () => {
    const { run, stored, adds, log } = openStore({
      done: { state: 'completed' },
      broken: { state: 'failed' },
      running: { state: 'active' },
      later: { state: 'delayed' },
    })
    const inputs = ['done', 'broken', 'running', 'later', 'new'].map((id) => ({ id }))
    expect(await run(inputs)).toEqual([{ id: 'new' }, { id: 'done' }, { id: 'broken' }])
    expect(adds[1]).toEqual([{ id: 'done' }, { id: 'broken' }])
    expect([...stored.keys()]).toEqual(['running', 'later'])
    expect(log).toEqual([
      'open',
      'watch glide:{mail}:job:done',
      'watch glide:{mail}:job:broken',
      'watch glide:{mail}:job:running',
      'unwatch',
      'watch glide:{mail}:job:later',
      'unwatch',
      'close',
    ])
  })

  it('does not add again when nothing was finished, or a retry won the race', async () => {
    const { run, adds } = openStore({
      running: { state: 'active' },
      retried: { state: 'failed', retried: true },
    })
    expect(await run([{ id: 'running' }, { id: 'retried' }])).toEqual([])
    expect(adds).toHaveLength(1)
  })

  it('ignores a skipped input that has no custom id', async () => {
    const { run, log } = openStore({})
    expect(await run([{}], { enqueueBulk: async () => [] })).toEqual([])
    expect(log).toEqual([])
  })

  it('rebuilds an input from the data of the record it removed', async () => {
    const bytes = new TextEncoder().encode('{"cursor":2}')
    const { run, adds } = openStore({
      text: { state: 'completed', data: '{"cursor":1}' },
      bytes: { state: 'failed', data: bytes },
      empty: { state: 'failed', data: null },
    })
    await run([{ id: 'text' }, { id: 'bytes' }, { id: 'empty' }], {
      reactivatedInput: (input, data) => ({ ...input, note: JSON.stringify(data) }),
    })
    expect(adds[1]).toEqual([
      { id: 'text', note: '{"cursor":1}' },
      { id: 'bytes', note: '{"cursor":2}' },
      { id: 'empty' },
    ])
  })

  it('adds the original input when its record disappeared after the first add', async () => {
    const { run, stored, adds } = openStore({ gone: { state: 'completed', data: '{}' } })
    const jobIdOf = ({ id }: Input) => {
      stored.delete('gone')
      return id
    }
    const reactivatedInput = () => ({ note: 'rebuilt' })
    expect(await run([{ id: 'gone' }], { reactivatedInput, jobIdOf })).toEqual([{ id: 'gone' }])
    expect(adds[1]).toEqual([{ id: 'gone' }])
  })

  it('prefers the prefix of the call, then the configured one', async () => {
    const { run, log } = openStore({ job: { state: 'active' } }, { prefix: 'app' })
    await run([{ id: 'job' }])
    await run([{ id: 'job' }], { prefix: 'test' })
    expect(log.filter((line) => line.startsWith('watch'))).toEqual([
      'watch app:{mail}:job:job',
      'watch test:{mail}:job:job',
    ])
  })

  it('keeps the retained data when one batch repeats an id', async () => {
    const { run, adds } = openStore({ twice: { state: 'completed', data: '{"cursor":1}' } })
    await run([{ id: 'twice' }, { id: 'twice' }], {
      reactivatedInput: (input, data) => ({ ...input, note: JSON.stringify(data) }),
    })
    expect(adds[1]).toEqual([
      { id: 'twice', note: '{"cursor":1}' },
      { id: 'twice', note: '{"cursor":1}' },
    ])
  })

  it('keeps a record it cannot rebuild, adds the others, then rejects', async () => {
    const { run, stored, adds, log } = openStore({
      first: { state: 'completed', data: '{}' },
      broken: { state: 'completed', data: 'not json' },
      last: { state: 'failed', data: '{}' },
    })
    const inputs = [{ id: 'first' }, { id: 'broken' }, { id: 'last' }]
    await expect(run(inputs, { reactivatedInput: (input) => input })).rejects.toThrow(SyntaxError)
    expect(adds[1]).toEqual([{ id: 'first' }, { id: 'last' }])
    expect([...stored.keys()]).toEqual(['broken'])
    expect(log.at(-1)).toBe('close')
  })

  it('stops at a failed lookup but still adds what it already removed', async () => {
    const { run, stored, adds, log } = openStore({
      first: { state: 'completed' },
      lost: { state: 'completed', unreadable: true },
      later: { state: 'completed' },
    })
    const inputs = [{ id: 'first' }, { id: 'lost' }, { id: 'later' }]
    await expect(run(inputs)).rejects.toThrow('connection lost')
    expect(adds[1]).toEqual([{ id: 'first' }])
    expect([...stored.keys()]).toEqual(['lost', 'later'])
    expect(log.at(-1)).toBe('close')
  })

  it('still adds what it removed when closing fails, and reports every failure', async () => {
    const closeError = new Error('close failed')
    const { run, adds } = openStore(
      { first: { state: 'completed' }, lost: { state: 'failed', unreadable: true } },
      { closeError },
    )
    await expect(run([{ id: 'first' }, { id: 'lost' }])).rejects.toMatchObject({
      errors: [new Error('connection lost'), closeError],
    })
    expect(adds[1]).toEqual([{ id: 'first' }])
  })
})
