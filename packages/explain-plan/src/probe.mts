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
  const result = await explainAnalyze({ ...options, planOnly: true })
  const totalCost = planTotalCost(result.plan)
  if (totalCost === undefined) throw new Error(`Probe ${options.name} returned no plan cost`)
  return { settings: { ...options.localSettings }, total_cost: totalCost }
}
