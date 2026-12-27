import { describe, expect, it } from 'vitest'

import {
  isCheckViolation,
  isDeadlockDetected,
  isForeignKeyViolation,
  isLockNotAvailable,
  isSerializationFailure,
  isUniqueViolation,
} from './sqlstate-errors.mts'

const predicates = [
  { name: 'isUniqueViolation', matches: isUniqueViolation, code: '23505' },
  { name: 'isForeignKeyViolation', matches: isForeignKeyViolation, code: '23503' },
  { name: 'isCheckViolation', matches: isCheckViolation, code: '23514' },
  { name: 'isSerializationFailure', matches: isSerializationFailure, code: '40001' },
  { name: 'isDeadlockDetected', matches: isDeadlockDetected, code: '40P01' },
  { name: 'isLockNotAvailable', matches: isLockNotAvailable, code: '55P03' },
]

describe.each(predicates)('$name', ({ matches, code }) => {
  it('matches only its own SQLSTATE, on errors and plain objects', () => {
    expect(matches(Object.assign(new Error('failed'), { code }))).toBe(true)
    const matched = predicates.filter((other) => matches({ code: other.code }))
    expect(matched.map((other) => other.code)).toEqual([code])
  })

  it('rejects values that carry no code, and does not look at the cause', () => {
    for (const value of [null, undefined, code, {}, new Error('failed', { cause: { code } })]) {
      expect(matches(value)).toBe(false)
    }
  })
})

describe.each([
  { name: 'isUniqueViolation', matches: isUniqueViolation, code: '23505' },
  { name: 'isForeignKeyViolation', matches: isForeignKeyViolation, code: '23503' },
  { name: 'isCheckViolation', matches: isCheckViolation, code: '23514' },
])('$name with constraint names', ({ matches, code }) => {
  it('matches any of the named constraints', () => {
    const error = { code, constraint: 'users_email_key' }
    expect(matches(error, 'users_email_key')).toBe(true)
    expect(matches(error, 'users_name_key', 'users_email_key')).toBe(true)
    expect(matches(error, 'users_name_key')).toBe(false)
  })

  it('rejects an error without a constraint, and another code on the same constraint', () => {
    expect(matches({ code }, 'users_email_key')).toBe(false)
    expect(matches({ code: '23502', constraint: 'users_email_key' }, 'users_email_key')).toBe(false)
  })
})
