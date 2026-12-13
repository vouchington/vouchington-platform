import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { createPlanCapture, mergePlanCaptures, PLAN_CAPTURE_FORMAT } from './capture-file.mts'
import { readPlanCaptureFile, writePlanCaptureFile } from './capture-io.mts'
import { parsePlanCapture, PlanCaptureFormatError } from './capture-parse.mts'
import { result } from './test-helpers.mts'

const createdAt = new Date('2026-12-11T00:00:00.000Z')
const probe = { settings: { enable_seqscan: 'off' }, total_cost: 12.5 }
const first = result({ Plan: { 'Total Cost': 10 } }, { scenario_id: 'a', probes: { probe } })

function capture(ids: string[], passes = [[first], [first]]) {
  return createPlanCapture({ passes, completedScenarioIds: ids, createdAt })
}

describe('createPlanCapture', () => {
  it('stamps the format, version, and time, and copies its inputs', () => {
    const passes = [[first]]
    const made = createPlanCapture({
      passes,
      completedScenarioIds: ['a'],
      metadata: { shard: 'main-1', seedRows: 1000, cold: false },
      createdAt,
    })
    passes[0]!.push(first)
    expect(made).toEqual({
      format: PLAN_CAPTURE_FORMAT,
      version: 1,
      created_at: '2026-12-11T00:00:00.000Z',
      completed_scenario_ids: ['a'],
      passes: [[first]],
      metadata: { shard: 'main-1', seedRows: 1000, cold: false },
    })
  })

  it('defaults the time to now and omits absent metadata', () => {
    const before = Date.now()
    const made = createPlanCapture({ passes: [[]], completedScenarioIds: [] })
    const after = Date.now()
    const createdAt = Date.parse(made.created_at)
    expect(createdAt).toBeGreaterThanOrEqual(before)
    expect(createdAt).toBeLessThanOrEqual(after)
    expect('metadata' in made).toBe(false)
  })

  it('rejects no passes and duplicate scenario ids', () => {
    expect(() => createPlanCapture({ passes: [], completedScenarioIds: [] })).toThrow(
      'at least one pass',
    )
    expect(() => capture(['a', 'a'])).toThrow('Scenario a appears more than once')
  })
})

describe('mergePlanCaptures', () => {
  it('joins shards pass by pass in the order given', () => {
    const second = result({}, { name: 'b' })
    const merged = mergePlanCaptures([capture(['a']), capture(['b'], [[second], [second]])], {
      metadata: { shards: 2 },
      createdAt,
    })
    expect(merged.completed_scenario_ids).toEqual(['a', 'b'])
    expect(merged.passes).toEqual([
      [first, second],
      [first, second],
    ])
    expect(merged.metadata).toEqual({ shards: 2 })
  })

  it('rejects no captures, mismatched pass counts, and a scenario in two shards', () => {
    expect(() => mergePlanCaptures([])).toThrow('at least one capture')
    expect(() => mergePlanCaptures([capture(['a']), capture(['b'], [[first]])])).toThrow(
      'pass count: 2 and 1',
    )
    expect(() => mergePlanCaptures([capture(['a']), capture(['a'])])).toThrow(
      'Scenario a appears more than once',
    )
  })
})

describe('plan capture files', () => {
  const directories: string[] = []
  afterAll(() => Promise.all(directories.map((d) => rm(d, { recursive: true, force: true }))))

  it.each(['capture.json', 'nested/capture.json.gz'])('round-trips %s', async (name) => {
    const directory = await mkdtemp(join(tmpdir(), 'explain-plan-capture-'))
    directories.push(directory)
    const path = join(directory, name)
    const written = capture(['a'])
    await writePlanCaptureFile(path, written)
    expect(await readPlanCaptureFile(path)).toEqual(written)
    const bytes = await readFile(path)
    const text = name.endsWith('.gz') ? gunzipSync(bytes).toString() : bytes.toString()
    expect(JSON.parse(text)).toEqual(written)
  })
})

describe('parsePlanCapture', () => {
  const valid = capture(['a'])
  const parseWith = (change: (document: Record<string, any>) => void) => {
    const document = JSON.parse(JSON.stringify(valid)) as Record<string, any>
    change(document)
    return () => parsePlanCapture(JSON.stringify(document))
  }

  it('keeps fields the format does not define', () => {
    const parsed = parsePlanCapture(
      JSON.stringify({ ...valid, passes: [[{ ...first, no_seq_scan_total_cost: 3 }]] }),
    )
    expect(parsed.passes[0]![0]).toMatchObject({ no_seq_scan_total_cost: 3 })
  })

  it('reads back a result whose plan is undefined', async () => {
    const planless = result(undefined, {
      function_calls: [{ funcname: 'f', calls: 1, total_time: 0, self_time: 0 }],
      function_calls_serial: true,
    })
    const parsed = parsePlanCapture(JSON.stringify({ ...valid, passes: [[planless]] }))
    expect(parsed.passes[0]![0]!.plan).toBeUndefined()
    expect(parsed.passes[0]![0]!.function_calls_serial).toBe(true)
  })

  it('accepts a result without optional fields', () => {
    const bare = result(null)
    expect(parsePlanCapture(JSON.stringify({ ...valid, passes: [[bare]] })).passes).toEqual([
      [bare],
    ])
  })

  it.each([
    ['invalid JSON', () => parsePlanCapture('{'), '$', 'is not valid JSON'],
    ['a non-object', () => parsePlanCapture('[]'), '$', 'expected an object'],
    ['another format', parseWith((d) => (d.format = 'x')), '$.format', 'expected "'],
    ['a newer version', parseWith((d) => (d.version = 2)), '$.version', 'unsupported version 2'],
    ['no created_at', parseWith((d) => delete d.created_at), '$.created_at', 'expected a string'],
    [
      'a non-array id list',
      parseWith((d) => (d.completed_scenario_ids = 'a')),
      '$.completed_scenario_ids',
      'expected an array',
    ],
    [
      'a non-string id',
      parseWith((d) => (d.completed_scenario_ids = [1])),
      '$.completed_scenario_ids[0]',
      'expected a string',
    ],
    ['no passes', parseWith((d) => (d.passes = [])), '$.passes', 'at least one pass'],
    ['a non-array pass', parseWith((d) => (d.passes = [{}])), '$.passes[0]', 'expected an array'],
    [
      'a result without a name',
      parseWith((d) => delete d.passes[1][0].name),
      '$.passes[1][0].name',
      'expected a string',
    ],
    [
      'a non-numeric time',
      parseWith((d) => (d.passes[0][0].planning_time_ms = '1')),
      '$.passes[0][0].planning_time_ms',
      'expected a number',
    ],
    [
      'a non-array function_calls',
      parseWith((d) => (d.passes[0][0].function_calls = {})),
      '$.passes[0][0].function_calls',
      'expected an array',
    ],
    [
      'a function call without a count',
      parseWith(
        (d) => (d.passes[0][0].function_calls = [{ funcname: 'f', total_time: 0, self_time: 0 }]),
      ),
      '$.passes[0][0].function_calls[0].calls',
      'expected a number',
    ],
    [
      'a non-boolean function_calls_serial',
      parseWith((d) => (d.passes[0][0].function_calls_serial = 'false')),
      '$.passes[0][0].function_calls_serial',
      'expected a boolean',
    ],
    [
      'a non-string scenario id',
      parseWith((d) => (d.passes[0][0].scenario_id = 1)),
      '$.passes[0][0].scenario_id',
      'expected a string',
    ],
    [
      'a probe without a cost',
      parseWith((d) => delete d.passes[0][0].probes.probe.total_cost),
      '$.passes[0][0].probes.probe.total_cost',
      'expected a number',
    ],
    [
      'a probe with a non-string setting',
      parseWith((d) => (d.passes[0][0].probes.probe.settings.enable_seqscan = false)),
      '$.passes[0][0].probes.probe.settings.enable_seqscan',
      'expected a string',
    ],
    [
      'non-scalar metadata',
      parseWith((d) => (d.metadata = { shard: {} })),
      '$.metadata.shard',
      'expected a string, number or boolean',
    ],
  ])('rejects %s with the offending path', (_, parse, path, message) => {
    let error: unknown
    try {
      parse()
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(PlanCaptureFormatError)
    expect((error as PlanCaptureFormatError).path).toBe(path)
    expect((error as Error).message).toContain(message)
  })

  it('accepts scalar metadata', () => {
    const withMetadata = parseWith((d) => (d.metadata = { shard: 'a', rows: 1, cold: true }))
    expect(withMetadata().metadata).toEqual({ shard: 'a', rows: 1, cold: true })
  })
})
