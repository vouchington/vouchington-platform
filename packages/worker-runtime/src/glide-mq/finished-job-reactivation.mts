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
  /**
   * Rebuilds an input from the data of its finished record, before that record is removed. Works
   * only with the default JSON job data, not with a queue's own `serializer` or `compression`.
   */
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
 *
 * A record that cannot be rebuilt stays, the other inputs are still added, and then the call
 * rejects. A failed lookup stops the pass: only the ids already freed are added again before the
 * call rejects. If the second add itself fails, the data of the records it replaces is lost.
 */
export function createFinishedJobReactivation(
  config: FinishedJobReactivationConfig,
): EnqueueBulkReactivatingFinished {
  return async ({ queue, inputs, jobIdOf, enqueueBulk, reactivatedInput, prefix }) => {
    const added = await enqueueBulk(inputs)
    const addedIds = new Set(added.map((job) => job.id))
    const skipped = new Map<string, typeof inputs>()
    for (const input of inputs) {
      const jobId = jobIdOf(input)
      if (jobId === undefined || addedIds.has(jobId)) continue
      skipped.set(jobId, [...(skipped.get(jobId) ?? []), input])
    }
    if (skipped.size === 0) return added

    const namespace = `${prefix ?? config.prefix ?? 'glide'}:{${queue.name}}`
    const { released, errors } = await releaseFinishedJobs(
      config,
      namespace,
      skipped,
      reactivatedInput,
    )
    const reactivated = released.length === 0 ? [] : await enqueueBulk(released)
    if (errors.length > 1)
      throw new AggregateError(errors, 'Could not reactivate every finished job')
    if (errors.length === 1) throw errors[0]
    return [...added, ...reactivated]
  }
}

type RebuildInput<TInput> = ReactivatingEnqueueOptions<TInput, unknown>['reactivatedInput']

/** Frees the ids held by a finished record or by none, and collects the inputs to add for them. */
async function releaseFinishedJobs<TInput>(
  config: FinishedJobReactivationConfig,
  namespace: string,
  skipped: Map<string, TInput[]>,
  rebuildInput: RebuildInput<TInput>,
): Promise<{ released: TInput[]; errors: unknown[] }> {
  const released: TInput[] = []
  const errors: unknown[] = []
  const dedicated = config.openClient()
  try {
    for (const [jobId, inputs] of skipped) {
      // oxlint-disable-next-line no-await-in-loop -- WATCH allows one lookup at a time on a connection
      const result = await releaseFinishedJob(
        dedicated.client,
        namespace,
        jobId,
        inputs,
        rebuildInput,
      )
      released.push(...result.inputs)
      errors.push(...result.errors)
    }
  } catch (error) {
    // The connection failed, so later lookups would too. The ids already freed are still added.
    errors.push(error)
  }
  await dedicated.close().catch((error: unknown) => errors.push(error))
  return { released, errors }
}

async function releaseFinishedJob<TInput>(
  client: TerminalJobRemovalClient,
  namespace: string,
  jobId: string,
  inputs: TInput[],
  rebuildInput: RebuildInput<TInput>,
): Promise<{ inputs: TInput[]; errors: unknown[] }> {
  const claim = await acquireTerminalJobRemoval(client, namespace, jobId)
  if (claim.state !== 'terminal') {
    await claim.release()
    return { inputs: claim.state === 'missing' ? inputs : [], errors: [] }
  }
  let replacements = inputs
  if (rebuildInput) {
    const stored = await claim.readData()
    try {
      const data = parseJobData(stored)
      if (data !== undefined) replacements = inputs.map((input) => rebuildInput(input, data))
    } catch (error) {
      await claim.release()
      return { inputs: [], errors: [error] }
    }
  }
  return { inputs: (await claim.remove()) ? replacements : [], errors: [] }
}

function parseJobData(data: unknown): unknown {
  if (data === null || data === undefined) return undefined
  const text = typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString('utf8')
  return JSON.parse(text)
}
