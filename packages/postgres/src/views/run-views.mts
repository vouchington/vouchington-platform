import { getFilesFromFolder, readMigrationFile } from '../migration-runner/files.mts'
import { splitSqlStatements } from '../migration-runner/sql-statements.mts'
import type { QueryExecutor } from '../types.mts'
import { extractViewDeclarations, uniqueViewDeclarations } from './declarations.mts'
import { buildDropViewsStatement } from './drop.mts'

export type ViewLogger = { error: typeof console.error; log: typeof console.log }

export interface GeneratedViewSource {
  /** Filename used for ordering and diagnostics. */
  readonly name: string
  readonly sql: string
}

export interface RunViewsOptions {
  /** Folder of `.sql` view files. */
  folder: string
  /** Generated SQL interleaved with files in filename order. */
  generated?: readonly GeneratedViewSource[]
  /** Executes each statement. Callers choose the pool or transaction. */
  writer: QueryExecutor
  /**
   * Runs one source's statements atomically (e.g. `psql.withTransaction`), so a retried source never
   * re-runs statements that already committed. Defaults to running directly on `writer`.
   */
  withTransaction?: <Result>(handler: (writer: QueryExecutor) => Promise<Result>) => Promise<Result>
  /** Retry sources that fail until a pass makes no progress. Set false to fail on first error. */
  retryBlocked?: boolean
  /** Drop every declared view first, dependents before dependencies. */
  forced?: boolean
  /** Defaults to silent. */
  logger?: ViewLogger
}

type Attempt = { pending: GeneratedViewSource; success: boolean }

const silentLogger: ViewLogger = { error: () => {}, log: () => {} }

/**
 * Applies view SQL (`CREATE OR REPLACE VIEW`, materialized views, indexes) in repeated passes.
 * A source that fails because it depends on a view not yet created is retried after the others.
 * A pass that makes no progress throws the last error, naming the blocked sources. Requires
 * `loadSqlParserModule()` to have resolved.
 */
export async function runViews(options: RunViewsOptions): Promise<void> {
  const { folder, generated = [], writer, logger = silentLogger, retryBlocked = true } = options
  const inTransaction = options.withTransaction ?? ((handler) => handler(writer))
  const files = await Promise.all(
    getFilesFromFolder(folder, ['.sql']).map(async (name) => ({
      name,
      sql: await readMigrationFile(folder, name),
    })),
  )
  let pending = [...files, ...generated].toSorted((left, right) =>
    left.name.localeCompare(right.name),
  )

  if (options.forced) {
    const declarations = uniqueViewDeclarations(
      pending.flatMap((source) => extractViewDeclarations(source.sql)),
    )
    const dropStatement = buildDropViewsStatement(declarations)
    if (dropStatement) {
      await writer(dropStatement)
      logger.log('Forced view rebuild: dropped %d views before recreation', declarations.length)
    }
  }

  let lastError: unknown = null
  const attempt = async (source: GeneratedViewSource): Promise<Attempt> => {
    try {
      await inTransaction((target) => runViewStatements(target, source.sql))
      logger.log('View %s updated!', source.name)
      return { pending: source, success: true }
    } catch (err) {
      lastError = err
      return { pending: source, success: false }
    }
  }

  while (pending.length > 0) {
    const attempts: Attempt[] = []
    let halted = false
    // Sequential: a view may depend on one created earlier in the same pass.
    await pending.reduce(
      (previous, view) =>
        previous.then(async () => {
          if (halted) return
          const result = await attempt(view)
          attempts.push(result)
          halted = !result.success && !retryBlocked
        }),
      Promise.resolve(),
    )
    const remaining = attempts.flatMap((result) => (result.success ? [] : [result.pending]))
    if (remaining.length > 0 && (!retryBlocked || remaining.length === attempts.length)) {
      throwBlockedViews(remaining, lastError, logger)
    }
    pending = remaining
  }
}

async function runViewStatements(writer: QueryExecutor, sql: string): Promise<void> {
  await splitSqlStatements(sql).reduce(
    (previous, statement) =>
      previous.then(async () => {
        await writer(`/* runViews */ ${statement}`)
      }),
    Promise.resolve(),
  )
}

function throwBlockedViews(
  blocked: GeneratedViewSource[],
  lastError: unknown,
  logger: ViewLogger,
): never {
  const names = blocked.map((source) => source.name).join(', ')
  logger.error('ERROR: view recreation made no progress; blocked views: %s', names)
  logger.error(lastError)
  if (lastError instanceof Error) {
    throw new Error(`${lastError.message}\nBlocked views: ${names}`, { cause: lastError })
  }
  throw new Error(`View recreation made no progress for: ${names}`)
}
