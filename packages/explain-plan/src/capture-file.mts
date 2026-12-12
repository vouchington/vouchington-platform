import type { ExplainResult } from './types.mts'

/** Identifies a plan-capture document; readers reject any other value. */
export const PLAN_CAPTURE_FORMAT = 'vouchington-explain-plan-capture'

/** The only version this package writes. Readers reject other versions. */
export const PLAN_CAPTURE_VERSION = 1

/** Free-form run facts such as a shard name, seed size, or server version. */
export type PlanCaptureMetadata = Readonly<Record<string, string | number | boolean>>

/**
 * One capture run, stored as data so plans can be judged later without a database.
 * Each pass holds every capture of that pass in capture order. A second pass repeats the first
 * so a check can require a finding to repeat before it fails.
 */
export interface PlanCapture {
  format: typeof PLAN_CAPTURE_FORMAT
  version: typeof PLAN_CAPTURE_VERSION
  created_at: string
  /** Scenarios that ran to completion, in run order. */
  completed_scenario_ids: string[]
  passes: ExplainResult[][]
  metadata?: PlanCaptureMetadata
}

export interface CreatePlanCaptureOptions {
  passes: readonly (readonly ExplainResult[])[]
  completedScenarioIds: readonly string[]
  metadata?: PlanCaptureMetadata
  /** Defaults to the current time. */
  createdAt?: Date
}

export function createPlanCapture(options: CreatePlanCaptureOptions): PlanCapture {
  if (options.passes.length === 0) throw new Error('A plan capture needs at least one pass')
  assertUniqueScenarioIds(options.completedScenarioIds)
  return {
    format: PLAN_CAPTURE_FORMAT,
    version: PLAN_CAPTURE_VERSION,
    created_at: (options.createdAt ?? new Date()).toISOString(),
    completed_scenario_ids: [...options.completedScenarioIds],
    passes: options.passes.map((pass) => [...pass]),
    ...(options.metadata === undefined ? {} : { metadata: { ...options.metadata } }),
  }
}

/**
 * Joins captures from separate shards in the order given. Every shard must have the same number
 * of passes and no scenario may appear in two shards. Metadata is dropped: callers that need it
 * pass `metadata` for the merged run.
 */
export function mergePlanCaptures(
  captures: readonly PlanCapture[],
  options: { metadata?: PlanCaptureMetadata; createdAt?: Date } = {},
): PlanCapture {
  const [first] = captures
  if (first === undefined) throw new Error('mergePlanCaptures needs at least one capture')
  const passCount = first.passes.length
  for (const capture of captures) {
    if (capture.passes.length !== passCount) {
      throw new Error(
        `Plan captures disagree on pass count: ${passCount} and ${capture.passes.length}`,
      )
    }
  }
  return createPlanCapture({
    passes: first.passes.map((_, index) => captures.flatMap((capture) => capture.passes[index]!)),
    completedScenarioIds: captures.flatMap((capture) => capture.completed_scenario_ids),
    ...options,
  })
}

function assertUniqueScenarioIds(ids: readonly string[]): void {
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`Scenario ${id} appears more than once in a plan capture`)
    seen.add(id)
  }
}
