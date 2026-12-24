import type { PoolConfig } from 'pg'

import { nonNegativeInteger, positiveInteger } from './env-integers.mts'

const DEFAULT_POOL_MAX = 20
const DEFAULT_CONNECTION_TIMEOUT_MS = 5_000
const DEFAULT_STATEMENT_TIMEOUT_MS = 30_000
// PostgreSQL refuses the connection when statement_timeout is above this.
const MAX_STATEMENT_TIMEOUT_MS = 2_147_483_647
const DEFAULT_ADVISORY_LOCK_POOL_MAX = 4

export interface PsqlPoolConfiguration {
  common: PoolConfig & { allowExitOnIdle?: boolean }
  advisoryLockMax: number
  readMax: number
  readMin: number
  writeMax: number
  writeMin: number
}

export function getPsqlPoolConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): PsqlPoolConfiguration {
  if (env.NODE_ENV === 'test') {
    const max = positiveInteger(env, 'PG_TEST_POOL_MAX', DEFAULT_POOL_MAX)
    const advisoryLockMax = positiveInteger(
      env,
      'PG_ADVISORY_LOCK_POOL_MAX',
      Math.min(DEFAULT_ADVISORY_LOCK_POOL_MAX, max),
    )
    assertAdvisoryLockMax(advisoryLockMax, max)
    return {
      common: {
        allowExitOnIdle: true,
        connectionTimeoutMillis: 10_000,
        idle_in_transaction_session_timeout: 0,
        idleTimeoutMillis: 100,
        options: '-c jit=off',
        statement_timeout: 0,
      },
      advisoryLockMax,
      readMax: max,
      readMin: 0,
      writeMax: max,
      writeMin: 0,
    }
  }

  const compatibilityMax = positiveInteger(env, 'PG_POOL_MAX', DEFAULT_POOL_MAX)
  const readMax = positiveInteger(env, 'PG_READ_POOL_MAX', compatibilityMax)
  const writeMax = positiveInteger(env, 'PG_WRITE_POOL_MAX', compatibilityMax)
  const advisoryLockMax = positiveInteger(
    env,
    'PG_ADVISORY_LOCK_POOL_MAX',
    Math.min(DEFAULT_ADVISORY_LOCK_POOL_MAX, writeMax),
  )
  assertAdvisoryLockMax(advisoryLockMax, writeMax)
  const readMin = poolMin(env, 'PG_READ_POOL_MIN', 'read', readMax)
  const writeMin = poolMin(env, 'PG_WRITE_POOL_MIN', 'write', writeMax)
  return {
    common: {
      connectionTimeoutMillis: positiveInteger(
        env,
        'PG_CONNECTION_TIMEOUT_MS',
        DEFAULT_CONNECTION_TIMEOUT_MS,
      ),
      idle_in_transaction_session_timeout: 10_000,
      idleTimeoutMillis: 30_000,
      options: '-c jit=off',
      statement_timeout: statementTimeout(env),
    },
    advisoryLockMax,
    readMax,
    readMin,
    writeMax,
    writeMin,
  }
}

function statementTimeout(env: NodeJS.ProcessEnv): number {
  const timeout = positiveInteger(env, 'PG_STATEMENT_TIMEOUT_MS', DEFAULT_STATEMENT_TIMEOUT_MS)
  if (timeout > MAX_STATEMENT_TIMEOUT_MS) {
    throw new Error(
      `PG_STATEMENT_TIMEOUT_MS must be at most ${MAX_STATEMENT_TIMEOUT_MS}, got ${timeout}`,
    )
  }
  return timeout
}

function poolMin(env: NodeJS.ProcessEnv, name: string, pool: string, max: number): number {
  const min = nonNegativeInteger(env, name, 0)
  if (min > max) {
    throw new Error(
      `${name} must be less than or equal to the ${pool} pool max (${max}), got ${min}`,
    )
  }
  return min
}

function assertAdvisoryLockMax(advisoryLockMax: number, writeMax: number): void {
  if (advisoryLockMax > writeMax) {
    throw new Error(
      `PG_ADVISORY_LOCK_POOL_MAX must be less than or equal to the write pool max (${writeMax}), got ${advisoryLockMax}`,
    )
  }
}
