import { explainAnalyze, type ExplainAnalyzeOptions } from './explain-analyze.mts'
import type { ExplainProbe } from './types.mts'

/** The root node's `Total Cost`, or undefined when the plan has none. */
export function planTotalCost(plan: unknown): number | undefined {
  if (typeof plan !== 'object' || plan === null) return undefined
  const root = (plan as Record<string, unknown>)['Plan']
  if (typeof root !== 'object' || root === null) return undefined
  const cost = (root as Record<string, unknown>)['Total Cost']
  return typeof cost === 'number' ? cost : undefined
}

export interface ExplainProbeOptions extends Omit<ExplainAnalyzeOptions, 'planOnly'> {
  /** Planner settings that force the alternative plan, such as `{ enable_seqscan: 'off' }`. */
  localSettings: Readonly<Record<string, string>>
}

/**
 * Plans the statement without executing it under `localSettings` and returns the plan's total
 * cost. Comparing it with the normal plan's cost shows how close the planner's alternative is.
 */
export async function explainProbe(options: ExplainProbeOptions): Promise<ExplainProbe> {
  // explainAnalyze overrides these keys from its own options, so recording them here would
  // label the probe with settings that were never applied.
  const overridden =
    options.workMem === undefined
      ? ['jit', 'plan_cache_mode']
      : ['jit', 'plan_cache_mode', 'work_mem']
  // Snapshot first, so the recorded settings are the ones applied even if the caller mutates its
  // object while the capture runs. PostgreSQL setting names are case-insensitive.
  const settings = { ...options.localSettings }
  const names = new Set(Object.keys(settings).map((key) => key.toLowerCase()))
  for (const key of overridden) {
    if (names.has(key)) {
      throw new Error(`Probe ${options.name}: set ${key} through its own option, not localSettings`)
    }
  }
  const result = await explainAnalyze({ ...options, localSettings: settings, planOnly: true })
  const totalCost = planTotalCost(result.plan)
  if (totalCost === undefined) throw new Error(`Probe ${options.name} returned no plan cost`)
  return { settings, total_cost: totalCost }
}
