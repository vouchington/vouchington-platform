import { Ajv, type ValidateFunction } from 'ajv'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { findSchemaViolation } from './validator.mts'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('findSchemaViolation error retention', () => {
  it('keeps no rejected input on its cached validators', () => {
    const compile = vi.spyOn(Ajv.prototype, 'compile')
    const schema = {
      oneOf: [
        {
          type: 'object',
          properties: {
            option: { enum: ['get'] },
            arguments: { type: 'object', additionalProperties: false },
          },
        },
      ],
    }

    expect(findSchemaViolation(schema, { option: 'get', arguments: { a: 1 } })).not.toBeNull()
    expect(findSchemaViolation(schema, { option: 'other', arguments: {} })).not.toBeNull()
    const compiled = compile.mock.results.map((result) => result.value as ValidateFunction)
    expect(compiled).toHaveLength(2)
    expect(compiled.map((validate) => validate.errors)).toEqual([null, null])
  })
})
