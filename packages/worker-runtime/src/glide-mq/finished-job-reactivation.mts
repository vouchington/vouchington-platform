import type { Job, Queue } from 'glide-mq'
import {
  acquireTerminalJobRemoval,
  type TerminalJobRemovalClient,
} from '@vouchington/utils/terminal-job-removal'

export interface FinishedJobReactivationConfig {
  /**
   * Opens the command client for one call's lookups, only when an add was skipped. It must be a
   * connection of its own, because WATCH applies to the whole connection.
   */
  openClient(): { client: TerminalJobRemovalClient; close(): Promise<void> }
  /** Key prefix of the queues; default `glide`. */
  prefix?: string | undefined
}

export interface ReactivatingEnqueueOptions<TInput, TJob> {
  queue: Pick<Queue, 'name'>
  inputs: TInput[]
  /** The custom job id of an input. An input without one is never reactivated. */
  jobIdOf: (input: TInput) => string | undefined
  /** Adds the inputs and resolves the jobs that were added, leaving out the skipped ones. */
  enqueueBulk: (inputs: TInput[]) => Promise<TJob[]>
  /** Rebuilds an input from the data of the finished record that this call removed. */
  reactivatedInput?: ((input: TInput, retainedData: unknown) => TInput) | undefined
  /** Overrides the configured prefix. */
  prefix?: string | undefined
}

export type EnqueueBulkReactivatingFinished = <TInput, TJob extends Pick<Job, 'id'>>(
  options: ReactivatingEnqueueOptions<TInput, TJob>,
) => Promise<TJob[]>

/**
 * Builds an enqueue that adds `inputs`, then adds again the ones whose custom job id was held only
 * by a finished record.
 *
 * GlideMQ skips an add while any record has its `jobId`, and that includes a completed or failed
 * one that `removeOnComplete` or `removeOnFail` retains. A dispatcher that offers the same id
 * again would then be skipped on every pass.
 *
 * Only a completed or failed record is removed, under WATCH, so a concurrent retry wins and the
 * input waits for the caller's next pass. A waiting, prioritized, delayed, or active job is never
 * touched. Lookups run one at a time, so the caller bounds the size of `inputs`.
 */
export function createFinishedJobReactivation(
  config: FinishedJobReactivationConfig,
): EnqueueBulkReactivatingFinished {
  return async ({ queue, inputs, jobIdOf, enqueueBulk, reactivatedInput, prefix }) => {
    const added = await enqueueBulk(inputs)
    const addedIds = new Set(added.map((job) => job.id))
    const skipped = inputs.flatMap((input) => {
      const jobId = jobIdOf(input)
      return jobId === undefined || addedIds.has(jobId) ? [] : [{ input, jobId }]
    })
    if (skipped.length === 0) return added

    const released = await releaseFinishedJobIds(
      config,
      `${prefix ?? config.prefix ?? 'glide'}:{${queue.name}}`,
      skipped.map(({ jobId }) => jobId),
      reactivatedInput !== undefined,
    )
    const reactivated = skipped.flatMap(({ input, jobId }) => {
      if (!released.has(jobId)) return []
      const retainedData = released.get(jobId)
      return [
        retainedData === undefined || !reactivatedInput
          ? input
          : reactivatedInput(input, retainedData),
      ]
    })
    if (reactivated.length === 0) return added
    return [...added, ...(await enqueueBulk(reactivated))]
  }
}

/** Frees the ids held by a finished record or by none, with the record's data when asked. */
async function releaseFinishedJobIds(
  config: FinishedJobReactivationConfig,
  namespace: string,
  jobIds: string[],
  readData: boolean,
): Promise<Map<string, unknown>> {
  const released = new Map<string, unknown>()
  const dedicated = config.openClient()
  try {
    for (const jobId of jobIds) {
      // oxlint-disable-next-line no-await-in-loop -- WATCH allows one lookup at a time on a connection
      const claim = await acquireTerminalJobRemoval(dedicated.client, namespace, jobId)
      if (claim.state === 'terminal') {
        // oxlint-disable-next-line no-await-in-loop -- see above
        const data = readData ? parseJobData(await claim.readData()) : undefined
        // oxlint-disable-next-line no-await-in-loop -- see above
        if (await claim.remove()) released.set(jobId, data)
      } else {
        if (claim.state === 'missing') released.set(jobId, undefined)
        // oxlint-disable-next-line no-await-in-loop -- see above
        await claim.release()
      }
    }
  } finally {
    await dedicated.close()
  }
  return released
}

function parseJobData(data: unknown): unknown {
  if (data === null || data === undefined) return undefined
  const text = typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString('utf8')
  return JSON.parse(text)
}
