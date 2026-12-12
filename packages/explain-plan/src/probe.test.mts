import { describe, expect, it } from 'vitest'
import { explainProbe, planTotalCost } from './probe.mts'
import type { WithExplainClient } from './types.mts'

function returningPlan(plan: unknown): { withClient: WithExplainClient; statements: string[] } {
  const statements: string[] = []
  const withClient: WithExplainClient = (run) =>
    run({
      async query(text) {
        statements.push(text)
        return { rows: text.startsWith('EXPLAIN') ? [{ 'QUERY PLAN': [plan] }] : [] }
      },
    })
  return { withClient, statements }
}

describe('planTotalCost', () => {
  it.each([
    [{ Plan: { 'Total Cost': 4.5 } }, 4.5],
    [{ Plan: { 'Total Cost': '4.5' } }, undefined],
    [{ Plan: null }, undefined],
    [{}, undefined],
    [null, undefined],
    ['plan', undefined],
  ])('reads %j as %s', (plan, cost) => {
    expect(planTotalCost(plan)).toBe(cost)
  })
})

describe('explainProbe', () => {
  it('plans without executing under the given settings', async () => {
    const { withClient, statements } = returningPlan({ Plan: { 'Total Cost': 7 } })
    const settings = { enable_seqscan: 'off' }
    const probe = await explainProbe({
      withClient,
      name: 'q',
      text: 'SELECT 1',
      localSettings: settings,
    })
    expect(probe).toEqual({ settings: { enable_seqscan: 'off' }, total_cost: 7 })
    expect(probe.settings).not.toBe(settings)
    expect(statements.find((s) => s.startsWith('EXPLAIN'))).toMatch(/^EXPLAIN \(FORMAT JSON\)/)
  })

  it('rejects a plan without a cost', async () => {
    const { withClient } = returningPlan({})
    await expect(
      explainProbe({ withClient, name: 'q', text: 'SELECT 1', localSettings: {} }),
    ).rejects.toThrow('Probe q returned no plan cost')
  })
})
