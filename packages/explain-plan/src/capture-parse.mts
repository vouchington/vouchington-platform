import { PLAN_CAPTURE_FORMAT, PLAN_CAPTURE_VERSION, type PlanCapture } from './capture-file.mts'

/** A plan-capture document that is not valid JSON or does not match the format. */
export class PlanCaptureFormatError extends Error {
  override name = 'PlanCaptureFormatError'
  /** JSON path of the offending value, such as `$.passes[0][3].name`. */
  readonly path: string

  constructor(path: string, message: string, options?: ErrorOptions) {
    super(`${path}: ${message}`, options)
    this.path = path
  }
}

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function expectRecord(value: unknown, path: string): Json {
  if (!isRecord(value)) throw new PlanCaptureFormatError(path, 'expected an object')
  return value
}

function expectArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw new PlanCaptureFormatError(path, 'expected an array')
  return value
}

function expectType(record: Json, key: string, type: 'string' | 'number', path: string): void {
  if (typeof record[key] !== type) {
    throw new PlanCaptureFormatError(`${path}.${key}`, `expected a ${type}`)
  }
}

function expectOptionalType(record: Json, key: string, type: string, path: string): void {
  if (record[key] !== undefined && typeof record[key] !== type) {
    throw new PlanCaptureFormatError(`${path}.${key}`, `expected a ${type}`)
  }
}

function checkProbes(value: unknown, path: string): void {
  if (value === undefined) return
  for (const [name, probe] of Object.entries(expectRecord(value, path))) {
    const probePath = `${path}.${name}`
    const record = expectRecord(probe, probePath)
    expectType(record, 'total_cost', 'number', probePath)
    const settings = expectRecord(record['settings'], `${probePath}.settings`)
    for (const [key, setting] of Object.entries(settings)) {
      if (typeof setting !== 'string') {
        throw new PlanCaptureFormatError(`${probePath}.settings.${key}`, 'expected a string')
      }
    }
  }
}

function checkFunctionCalls(value: unknown, path: string): void {
  if (value === undefined) return
  expectArray(value, path).forEach((call, index) => {
    const callPath = `${path}[${index}]`
    const record = expectRecord(call, callPath)
    expectType(record, 'funcname', 'string', callPath)
    for (const key of ['calls', 'total_time', 'self_time']) {
      expectType(record, key, 'number', callPath)
    }
  })
}

// `plan` is not required: a capture whose EXPLAIN returned no rows has an undefined plan, which
// JSON omits.
function checkResult(value: unknown, path: string): void {
  const record = expectRecord(value, path)
  for (const key of ['name', 'query_text', 'timestamp']) expectType(record, key, 'string', path)
  for (const key of ['execution_time_ms', 'planning_time_ms']) {
    expectType(record, key, 'number', path)
  }
  expectOptionalType(record, 'scenario_id', 'string', path)
  expectOptionalType(record, 'capture_index', 'number', path)
  expectOptionalType(record, 'plan_cache_mode', 'string', path)
  expectOptionalType(record, 'jit_mode', 'string', path)
  expectOptionalType(record, 'function_calls_serial', 'boolean', path)
  checkFunctionCalls(record['function_calls'], `${path}.function_calls`)
  checkProbes(record['probes'], `${path}.probes`)
}

/**
 * Parses and checks a plan-capture document. Fields this package does not define are kept, so
 * applications may store extra per-result facts beside the standard ones.
 */
export function parsePlanCapture(text: string): PlanCapture {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (cause) {
    throw new PlanCaptureFormatError('$', 'is not valid JSON', { cause })
  }
  const root = expectRecord(value, '$')
  if (root['format'] !== PLAN_CAPTURE_FORMAT) {
    throw new PlanCaptureFormatError('$.format', `expected "${PLAN_CAPTURE_FORMAT}"`)
  }
  if (root['version'] !== PLAN_CAPTURE_VERSION) {
    throw new PlanCaptureFormatError(
      '$.version',
      `unsupported version ${JSON.stringify(root['version'])}; this reader supports ${PLAN_CAPTURE_VERSION}`,
    )
  }
  expectType(root, 'created_at', 'string', '$')
  const ids = expectArray(root['completed_scenario_ids'], '$.completed_scenario_ids')
  ids.forEach((id, index) => {
    if (typeof id !== 'string') {
      throw new PlanCaptureFormatError(`$.completed_scenario_ids[${index}]`, 'expected a string')
    }
  })
  const passes = expectArray(root['passes'], '$.passes')
  if (passes.length === 0) throw new PlanCaptureFormatError('$.passes', 'needs at least one pass')
  passes.forEach((pass, passIndex) => {
    expectArray(pass, `$.passes[${passIndex}]`).forEach((result, index) =>
      checkResult(result, `$.passes[${passIndex}][${index}]`),
    )
  })
  if (root['metadata'] !== undefined) {
    for (const [key, entry] of Object.entries(expectRecord(root['metadata'], '$.metadata'))) {
      if (!['string', 'number', 'boolean'].includes(typeof entry)) {
        throw new PlanCaptureFormatError(
          `$.metadata.${key}`,
          'expected a string, number or boolean',
        )
      }
    }
  }
  return root as unknown as PlanCapture
}
