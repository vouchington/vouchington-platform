import { describe, expect, it } from 'vitest'
import { explainProbe, planTotalCost } from './probe.mts'
import type { WithExplainClient } from './types.mts'

function returningPlan(plan: unknown): { withClient: WithExplainClient; statements: string[] } {
  const statements: string[] = []
  const withClient: WithExplainClient = (run) =>
    run({
      async query(text) {
        statements.push(text)
        if (text.includes('track_functions')) throw new Error('denied')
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
    const plan = { Plan: { 'Node Type': 'Result', 'Total Cost': 7 } }
    const { withClient, statements } = returningPlan(plan)
    const settings = { enable_seqscan: 'off' }
    const probe = await explainProbe({
      withClient,
      name: 'q',
      text: 'SELECT 1',
      localSettings: settings,
    })
    expect(probe).toEqual({ settings, total_cost: 7, plan })
    expect(probe.settings).not.toBe(settings)
    expect(statements.join(' ')).not.toContain('pg_stat_xact_user_functions')
    expect(statements.filter((s) => s.startsWith('EXPLAIN'))).toEqual([
      expect.stringMatching(/^EXPLAIN \(FORMAT JSON\)/),
    ])
  })

  it.each([
    [{ jit: 'on' }, undefined, 'jit'],
    [{ plan_cache_mode: 'force_generic_plan' }, undefined, 'plan_cache_mode'],
    [{ work_mem: '1MB' }, '2MB', 'work_mem'],
    [{ JIT: 'on' }, undefined, 'jit'],
    [{ Work_Mem: '1MB' }, '2MB', 'work_mem'],
  ])('rejects %j that explainAnalyze would override', async (localSettings, workMem, key) => {
    const { withClient, statements } = returningPlan({ Plan: { 'Total Cost': 7 } })
    await expect(
      explainProbe({
        withClient,
        name: 'q',
        text: 'SELECT 1',
        localSettings,
        ...(workMem === undefined ? {} : { workMem }),
      }),
    ).rejects.toThrow(`Probe q: set ${key} through its own option, not localSettings`)
    expect(statements).toEqual([])
  })

  it('records work_mem from localSettings when no workMem option replaces it', async () => {
    const { withClient } = returningPlan({ Plan: { 'Total Cost': 7 } })
    const probe = await explainProbe({
      withClient,
      name: 'q',
      text: 'SELECT 1',
      localSettings: { work_mem: '1MB' },
    })
    expect(probe.settings).toEqual({ work_mem: '1MB' })
  })

  it('records the settings as applied when the caller mutates them mid-capture', async () => {
    const settings: Record<string, string> = { enable_seqscan: 'off' }
    const withClient: WithExplainClient = (run) =>
      run({
        async query(text) {
          settings['enable_seqscan'] = 'on'
          return {
            rows: text.startsWith('EXPLAIN')
              ? [{ 'QUERY PLAN': [{ Plan: { 'Total Cost': 1 } }] }]
              : [],
          }
        },
      })
    const probe = await explainProbe({
      withClient,
      name: 'q',
      text: 'SELECT 1',
      localSettings: settings,
    })
    expect(probe.settings).toEqual({ enable_seqscan: 'off' })
  })

  it('rejects a plan without a cost', async () => {
    const { withClient } = returningPlan({})
    await expect(
      explainProbe({ withClient, name: 'q', text: 'SELECT 1', localSettings: {} }),
    ).rejects.toThrow('Probe q returned no plan cost')
  })
})
