import * as AjvModule from 'ajv'
import type { ValidateFunction } from 'ajv'

import type { JsonSchema } from '../types.mts'
import { closeDeclaredInputObjects } from './contract.mts'
import { addMcpFormats } from './formats.mts'
import { describeViolation, listNames } from './violation-text.mts'

const NO_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: {},
  additionalProperties: false,
}

// One Ajv setup for everything the MCP surface validates: tool arguments on the way in and
// declared output schemas on the way out. Validators are cached per schema object identity.
const validators = new WeakMap<object, ValidateFunction>()
const selectedSchemas = new WeakMap<object, Map<object, object>>()
type AjvConstructor = typeof AjvModule.Ajv
// The default export is the CommonJS namespace under Node; bundlers may hand over the module itself.
/* v8 ignore next -- interop fallback for module shapes Node does not produce */
const AjvCtor = (AjvModule.default ?? AjvModule) as unknown as AjvConstructor

/**
 * The first violation of `schema` by `value`, or null when it conforms. The text names where and
 * which rule failed, and what the schema allows there. It never repeats an offending value or the
 * name of a property the schema refuses. The path does include the caller's own keys wherever the
 * schema accepts any key, such as a map.
 */
export function findSchemaViolation(schema: object, value: unknown): string | null {
  const validate = validators.get(schema) ?? compileValidator(schema)
  validators.set(schema, validate)
  if (validate(value)) return null
  return findSelectedArgumentViolation(schema, value) ?? describeRejection(schema, value, validate)
}

/**
 * Validates MCP tool arguments against a tool's `parameters` schema, closing declared input
 * objects and refusing unknown properties when `schema` is `null`.
 */
export function validateToolArguments(schema: JsonSchema | null, args: unknown): string | null {
  return findSchemaViolation(closeDeclaredInputObjects(schema ?? NO_PARAMETERS), args)
}

// Only a verbose error carries the schema that lists the allowed properties, but it also holds the
// rejected value, and validators compiled for a `$ref` keep their last errors out of reach. So the
// cached validator is not verbose, and an unknown property is described by one that is discarded.
function describeRejection(schema: object, value: unknown, validate: ValidateFunction): string {
  if (validate.errors?.[0]?.keyword !== 'additionalProperties')
    return describeViolation(validate.errors)
  const verbose = compileValidator(schema, true)
  verbose(value)
  return describeViolation(verbose.errors)
}

// A failing oneOf can report another option's discriminator first. Preserve the selected source's
// argument diagnostic, after the complete envelope has already failed validation.
function findSelectedArgumentViolation(schema: object, value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  const input = value as Record<string, unknown>
  const root = schema as Record<string, unknown>
  const branches = root['oneOf']
  if (!Array.isArray(branches)) return null
  const known: unknown[] = []
  for (const branch of branches as Record<string, unknown>[]) {
    const properties = branch['properties'] as Record<string, Record<string, unknown>> | undefined
    const options = properties?.['option']?.['enum']
    const argumentsSchema = properties?.['arguments']
    // Without every branch's options, the list would be incomplete.
    if (!Array.isArray(options)) return null
    known.push(...(options as unknown[]))
    if (!options.includes(input['option'])) continue
    if (!argumentsSchema || !('arguments' in input)) return null
    const cached = selectedSchemas.get(schema) ?? new Map<object, object>()
    selectedSchemas.set(schema, cached)
    const selected = cached.get(branch) ?? {
      ...argumentsSchema,
      $defs: root['$defs'] ?? {},
      // Draft-07 definitions referenced from the argument schema must resolve here too.
      ...(root['definitions'] ? { definitions: root['definitions'] } : {}),
    }
    cached.set(branch, selected)
    return findSchemaViolation(selected, input['arguments'])
  }
  return `/option must be equal to one of the allowed values${listNames(known)}`
}

function compileValidator(schema: object, verbose = false): ValidateFunction {
  const ajv = new AjvCtor({ allErrors: false, strict: false, verbose })
  addMcpFormats(ajv)
  return ajv.compile(schema)
}
