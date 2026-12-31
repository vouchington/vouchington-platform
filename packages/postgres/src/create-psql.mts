import pg from 'pg'

import { createQueryApi } from './clients.mts'
import { withLibpqCompat } from './connection-string.mts'
import { createCursorApi } from './cursors.mts'
import { createPipelineBatch } from './pipeline-batch.mts'
import { getPsqlPoolConfiguration } from './pool-config.mts'
import { createTransactionApi } from './transactions.mts'
import { createBoundedTransactionApi } from './bounded-transaction-api.mts'
import { installPgTypeParsers } from './type-parsers.mts'
import type { CreatePsqlOptions, Psql } from './create-psql-types.mts'
import { deferUntilVectorTypes, ignoreMissingVectorType, registerPgVectorTypes } from './vector.mts'
import { createMigrationRunner } from './migration-runner/fixed-migrations.mts'
import { resolveMigrationTimeouts } from './migration-runner/migration-options.mts'
import { withMigrationRunnerSession } from './migration-runner/migration-session.mts'

export type { CreatePsqlOptions, Psql } from './create-psql-types.mts'

export function createPsql(options: CreatePsqlOptions): Psql {
  installPgTypeParsers()
  const env = options.env ?? process.env
  const errorHandler = options.errorHandler ?? defaultErrorHandler
  const connectionString = withLibpqCompat(options.connectionString)
  const readConnectionString = withLibpqCompat(
    options.readConnectionString ?? options.connectionString,
  )
  const poolConfiguration = getPsqlPoolConfiguration(env)
  const writePool = new pg.Pool({
    ...poolConfiguration.common,
    connectionString,
    max: poolConfiguration.writeMax,
    min: poolConfiguration.writeMin,
  })
  const advisoryLockPool = new pg.Pool({
    ...poolConfiguration.common,
    connectionString,
    max: poolConfiguration.advisoryLockMax,
  })
  const readPool = new pg.Pool({
    ...poolConfiguration.common,
    ...(options.readPlanCacheMode && {
      options: `${poolConfiguration.common.options} -c plan_cache_mode=${options.readPlanCacheMode}`,
    }),
    connectionString: readConnectionString,
    max: poolConfiguration.readMax,
    min: poolConfiguration.readMin,
  })
  for (const pool of [writePool, readPool, advisoryLockPool]) {
    pool.on('error', errorHandler)
  }

  const runtime = {
    pools: { write: writePool, read: readPool, advisoryLock: advisoryLockPool },
    env,
    errorHandler,
    onQueryTiming: options.onQueryTiming,
    onBeforeQuery: options.onBeforeQuery,
    databaseName: options.databaseName,
  }

  if (options.vector) {
    const register = (url: string) =>
      registerPgVectorTypes(url).catch((error) => ignoreMissingVectorType(error, errorHandler))
    deferUntilVectorTypes([writePool, readPool, advisoryLockPool], async () => {
      await Promise.all([
        register(connectionString),
        readConnectionString === connectionString ? undefined : register(readConnectionString),
      ])
    })
  }

  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await Promise.all([writePool.end(), readPool.end(), advisoryLockPool.end()])
  }
  options.onClose?.(close)

  const queryApi = createQueryApi(runtime)
  const transactionApi = createTransactionApi(runtime)
  const cursorApi = createCursorApi(runtime)

  return {
    writePool,
    readPool,
    advisoryLockPool,
    ...queryApi,
    ...transactionApi,
    ...createBoundedTransactionApi(runtime),
    pipelineBatch: createPipelineBatch(runtime),
    ...cursorApi,
    runMigrations: createMigrationRunner(runtime, options.migrationExtensions),
    withMigrationSession: (handler, timeouts) =>
      withMigrationRunnerSession(
        runtime,
        resolveMigrationTimeouts(timeouts ?? {}, runtime.env),
        handler,
      ),
    close,
  }
}

function defaultErrorHandler(error: Error): void {
  console.error(error)
}
