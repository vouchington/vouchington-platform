/** A `pg` error, or a plain object with its `code`, for one SQLSTATE. */
export type SqlstateError<Code extends string> = { code: Code; constraint?: string }

function hasSqlstate<Code extends string>(
  error: unknown,
  code: Code,
  constraints: readonly string[] = [],
): error is SqlstateError<Code> {
  if (typeof error !== 'object' || error === null) return false
  const { code: actual, constraint } = error as { code?: unknown; constraint?: unknown }
  if (actual !== code) return false
  return constraints.length === 0 || constraints.some((name) => name === constraint)
}

/** True for a `unique_violation`, of any of `constraints` when some are named. */
export function isUniqueViolation(
  error: unknown,
  ...constraints: string[]
): error is SqlstateError<'23505'> {
  return hasSqlstate(error, '23505', constraints)
}

/** True for a `foreign_key_violation`, of any of `constraints` when some are named. */
export function isForeignKeyViolation(
  error: unknown,
  ...constraints: string[]
): error is SqlstateError<'23503'> {
  return hasSqlstate(error, '23503', constraints)
}

/** True for a `check_violation`, of any of `constraints` when some are named. */
export function isCheckViolation(
  error: unknown,
  ...constraints: string[]
): error is SqlstateError<'23514'> {
  return hasSqlstate(error, '23514', constraints)
}

/** True for a `serialization_failure`. */
export function isSerializationFailure(error: unknown): error is SqlstateError<'40001'> {
  return hasSqlstate(error, '40001')
}

/** True for a `deadlock_detected`. */
export function isDeadlockDetected(error: unknown): error is SqlstateError<'40P01'> {
  return hasSqlstate(error, '40P01')
}

/** True for a `lock_not_available`, which a `lock_timeout` or `NOWAIT` raises. */
export function isLockNotAvailable(error: unknown): error is SqlstateError<'55P03'> {
  return hasSqlstate(error, '55P03')
}
