import { Ajv, type ValidateFunction } from 'ajv'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { findSchemaViolation } from './validator.mts'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('findSchemaViolation error retention', () => {
  it('keeps no rejected value on a cached validator, including one compiled for a $ref', () => {
    const compile = vi.spyOn(Ajv.prototype, 'compile')
    // A recursive definition is compiled as its own function, with its own errors.
    const schema = {
      $ref: '#/$defs/Node',
      $defs: {
        Node: {
          type: 'object',
          properties: { child: { $ref: '#/$defs/Node' }, id: { type: 'string' } },
          additionalProperties: false,
        },
      },
    }
    const input = { child: { id: { secret: 'value' } } }

    expect(findSchemaViolation(schema, input)).toBe('/child/id must be string')
    const root = compile.mock.results[0]!.value as ValidateFunction
    const node = root.schemaEnv.root.refs['#/$defs/Node'] as {
      validate?: ValidateFunction
    }
    const errors = node.validate?.errors
    expect(errors).toHaveLength(1)
    expect(JSON.stringify([root.errors, errors])).not.toContain('secret')
  })

  it('compiles a verbose validator only for an unknown property, and does not cache it', () => {
    const compile = vi.spyOn(Ajv.prototype, 'compile')
    const schema = { type: 'object', properties: { id: {} }, additionalProperties: false }

    expect(findSchemaViolation(schema, 'text')).toBe('/ must be object')
    expect(compile).toHaveBeenCalledOnce()
    findSchemaViolation(schema, { other: 1 })
    findSchemaViolation(schema, { other: 1 })
    expect(compile.mock.contexts.map((ajv) => (ajv as Ajv).opts.verbose)).toEqual([
      false,
      true,
      true,
    ])
  })
})
