import type { ErrorObject } from 'ajv'

const MAX_LISTED = 40

/** The first error as text. Only the schema's own names are listed, never the caller's. */
export function describeViolation(errors: readonly ErrorObject[] | null | undefined): string {
  const error = errors?.[0]
  /* v8 ignore next -- Ajv reports at least one error for an invalid value */
  if (!error) return '/ is invalid'
  const text = `${error.instancePath || '/'} ${error.message}`
  // Several errors mean a union failed, and the first describes only one of its branches.
  return errors.length === 1 ? text + listAllowed(error) : text
}

function listAllowed(error: ErrorObject): string {
  if (error.keyword === 'enum')
    return listNames((error.params as { allowedValues: unknown[] }).allowedValues)
  if (error.keyword !== 'additionalProperties') return ''
  const parent = error.parentSchema as {
    properties?: Record<string, unknown>
    patternProperties?: object
  }
  // Names alone would be an incomplete list when a pattern also admits keys.
  if (parent.patternProperties) return ''
  return listNames(Object.keys(parent.properties ?? {}))
}

/** ` (allowed: a, b)`, or `(allowed: none)`; empty when the list is too long to help. */
export function listNames(names: readonly unknown[]): string {
  if (names.length > MAX_LISTED) return ''
  return ` (allowed: ${names.length === 0 ? 'none' : names.map(nameText).join(', ')})`
}

// Enum members may be objects or arrays, which String() renders uselessly or cannot convert.
function nameText(name: unknown): string {
  return typeof name === 'string' ? name : JSON.stringify(name)
}
