import { Batch, GlideClient } from '@glidemq/speedkey'
import { Queue, Worker, type Job } from 'glide-mq'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { createFinishedJobReactivation } from './finished-job-reactivation.mts'

/**
 * Proves the retained-record behavior and native removal against real GlideMQ. Skips unless
 * `VALKEY_URL` (`host:port`) is set.
 */
const url = process.env.VALKEY_URL
/** Two waits fit in one test's timeout. */
const SETTLE_DEADLINE_MS = 2_000

type Payload = { id: string; cursor?: number; delay?: number }

describe.skipIf(!url)('finished job reactivation on a real Valkey', () => {
  const name = 'reactivation'
  const prefix = `reactivation-test-${crypto.randomUUID()}`
  const [host, port] = (url ?? ':').split(':')
  const addresses = [{ host: host!, port: Number(port) }]
  const connection = { connection: { addresses }, prefix }
  const runs: Payload[] = []
  const failing = new Set<string>()
  let settled = Promise.withResolvers<void>()
  let awaited = 0
  let queue: Queue<Payload>
  let worker: Worker<Payload>

  beforeAll(async () => {
    queue = new Queue<Payload>(name, connection)
    worker = new Worker<Payload>(
      name,
      async (job: Job<Payload>) => {
        runs.push(job.data)
        if (failing.has(job.id)) throw new Error('expected failure')
      },
      { ...connection, blockTimeout: 500 },
    )
    const settle = () => {
      awaited -= 1
      if (awaited === 0) settled.resolve()
    }
    worker.on('completed', settle)
    worker.on('failed', settle)
    await worker.waitUntilReady()
  })

  afterEach(() => {
    runs.length = 0
    failing.clear()
  })

  afterAll(async () => {
    await worker.close()
    await queue.obliterate({ force: true })
    await queue.close()
  })

  /** Resolves once `count` more jobs have completed or failed. */
  const afterSettling = async <T,>(count: number, enqueue: () => Promise<T>): Promise<T> => {
    settled = Promise.withResolvers<void>()
    awaited = count
    const result = await enqueue()
    const deadline = setTimeout(() => {
      settled.reject(new Error(`${awaited} of ${count} jobs did not complete or fail in time`))
    }, SETTLE_DEADLINE_MS)
    try {
      await settled.promise
    } finally {
      clearTimeout(deadline)
    }
    return result
  }

  const addBulk = async (inputs: Payload[]): Promise<Job<Payload>[]> =>
    queue.addBulk(
      inputs.map((data) => ({
        name: 'work',
        data,
        opts: {
          jobId: data.id,
          attempts: 1,
          removeOnComplete: 100,
          removeOnFail: 100,
          ...(data.delay === undefined ? {} : { delay: data.delay }),
        },
      })),
    )

  const enqueue = createFinishedJobReactivation({
    prefix,
    openClient: () => {
      const connected = GlideClient.createClient({ addresses })
      return {
        client: {
          watch: async (keys) => (await connected).watch(keys),
          unwatch: async () => (await connected).unwatch(),
          hget: async (key, field) => (await connected).hget(key, field),
          removeJob: async (keys, args) =>
            (await connected).exec(new Batch(true).fcall('glidemq_removeJob', keys, args), true),
        },
        close: async () => (await connected).close(),
      }
    },
  })

  it('runs completed and failed jobs again and leaves a delayed job alone', async () => {
    failing.add('failed')
    const later = { id: 'later', delay: 60_000 }
    await afterSettling(2, () => addBulk([{ id: 'completed' }, { id: 'failed' }, later]))
    failing.clear()
    const inputs = [{ id: 'completed' }, { id: 'failed' }, later]
    // The premise: GlideMQ skips every one of these ids.
    expect(await addBulk(inputs)).toEqual([])

    const added = await afterSettling(2, () =>
      enqueue({ queue, inputs, jobIdOf: ({ id }) => id, enqueueBulk: addBulk }),
    )

    expect(added.map((job) => job.id)).toEqual(['completed', 'failed'])
    expect(runs.map(({ id }) => id).toSorted()).toEqual([
      'completed',
      'completed',
      'failed',
      'failed',
    ])
    expect(await (await queue.getJob('later'))?.getState()).toBe('delayed')
  })

  it('hands the data of the finished record to the replacement', async () => {
    await afterSettling(1, () => addBulk([{ id: 'paged', cursor: 7 }]))
    await afterSettling(1, () =>
      enqueue({
        queue,
        inputs: [{ id: 'paged' }],
        jobIdOf: ({ id }) => id,
        enqueueBulk: addBulk,
        reactivatedInput: (input, retained) => ({
          ...input,
          cursor: (retained as { cursor: number }).cursor + 1,
        }),
      }),
    )
    expect(runs).toEqual([
      { id: 'paged', cursor: 7 },
      { id: 'paged', cursor: 8 },
    ])
  })
})
