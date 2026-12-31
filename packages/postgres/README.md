# @vouchington/postgres

Opinionated PostgreSQL runtime for Vouchington-style Node.js services.

The package is a factory on top of `pg`. It owns three connection pools, annotated query helpers,
bounded pipelined batches, transaction orchestration, cursor streaming, and a checksummed
migration runner. Product schema stays in the application.

## Install

```sh
pnpm add @vouchington/postgres
```

Requires Node.js 24 or newer.

## Quick start

```ts
import sql from 'sql-template-strings'
import { createPsql } from '@vouchington/postgres'

const psql = createPsql({
  connectionString: process.env.DATABASE_URL!,
  readConnectionString: process.env.READ_DATABASE_URL,
})

await psql.read(sql`/* listUsers */ SELECT id FROM users LIMIT 1`)
await psql.withTransaction(async (query) => {
  await query(sql`/* insertUser */ INSERT INTO users (id) VALUES (${id})`)
})
await using transaction = await psql.beginTransaction()
await transaction(sql`/* insertUser */ INSERT INTO users (id) VALUES (${id})`)
await transaction.commit()
await psql.close()
```

`beginTransaction()` and `beginBoundedTransaction()` return an explicitly owned transaction. Call
`commit()` to persist it; leaving the scope without committing rolls it back. Bounded transactions
use PostgreSQL's `read committed` isolation by default; pass `isolationLevel: 'serializable'` or
`'repeatable read'` with the connection and statement timeout budgets when a stricter level is
needed. A serialization failure retains PostgreSQL's `40001` code for caller handling.
By default, `beginTransaction()` acquires and releases a write-pool client. To select a pool, pass it as
`{ client: pool }`; the resource acquires and releases that pool's client. To use an inactive
caller-managed `pg.PoolClient`, pass `{ client }`; the resource settles the transaction but never
releases the caller's client. Active caller-managed clients are rejected rather than nested. Pass a
transaction's callable query to nested work.

Opening a transaction on a connection this package acquires sends nothing. `BEGIN`, and for bounded
transactions the statement timeout, go out in one round trip just before the transaction's first
statement, which is sent only once PostgreSQL has confirmed them. If `BEGIN` fails, for example on a
statement timeout, the statement is never sent, so a write cannot commit outside the transaction. A
transaction settled before any statement sends `BEGIN` on its own first.
Reading `transaction.client` before the first statement sends `BEGIN` (and the timeout) immediately,
so work run directly on that client comes after `BEGIN`. As a result, those transactions no
longer reject from `beginTransaction()` or `beginBoundedTransaction()` for `BEGIN` failures; those
errors, including the dirty-connection error below, surface from the first statement or from
`commit()`. A transaction on a caller-managed `pg.PoolClient` still begins before it is returned.

A pooled connection released while its transaction was still open is never reused silently. When an
owned transaction's `BEGIN` reports that a transaction is already in progress (SQLSTATE `25001`),
the transaction's first query call rejects without sending its statement, every later call rejects,
and the connection is destroyed, which rolls back the abandoned work. This check adds no round trip,
but it relies on the WARNING reaching the client, so keep `client_min_messages` at `warning` or lower.

Only the transaction's own query function waits for `BEGIN`. A statement sent directly on
`transaction.client` is queued behind `BEGIN` and can still reach PostgreSQL when `BEGIN` fails or
reports `25001`, so send writes through the query function.

If a caller-managed resource's `commit()` fails, disposal makes one compensating `ROLLBACK` attempt
without releasing the client and preserves the commit error. Explicit resource rollback failures,
including async disposal, surface directly to the caller; callback transaction cleanup failures are
reported through the configured `errorHandler`. The caller still owns the client and must destroy it
with `client.release(true)` before it can return to a pool.

## Connection model

`createPsql()` creates three `pg` pools:

- `writePool` — primary writes and transaction clients
- `readPool` — replica-safe reads when `readConnectionString` is set
- `advisoryLockPool` — session advisory locks that must not consume `writePool`

When PostgreSQL closes an idle connection, each pool reports the error to the configured
`errorHandler`; `pg` removes the connection and opens a replacement on the next query. Failures on
an active query still reject that query.

Production defaults: `statement_timeout = 30s`, `idle_in_transaction_session_timeout = 10s`,
`jit=off`. `PG_STATEMENT_TIMEOUT_MS` changes the statement timeout for all three pools: a positive
integer up to 2147483647 (PostgreSQL's maximum), so `0` (no limit) throws. Transactions and migrations that set their own statement timeout
keep it, and test mode has no limit. Pool size comes from `PG_READ_POOL_MAX`, `PG_WRITE_POOL_MAX`, and
`PG_ADVISORY_LOCK_POOL_MAX` (`PG_POOL_MAX` is the compatibility fallback). `PG_READ_POOL_MIN` and
`PG_WRITE_POOL_MIN` (default 0, at most the pool's max) set pg-pool's `min` on the read and write
pools: idle connections up to that count stay open instead of closing after 30 seconds. They are not
opened ahead of the first queries. The advisory-lock pool and test-mode pools keep `min` at 0.

`createPsql({ readPlanCacheMode })` sets PostgreSQL's `plan_cache_mode` on `readPool` connections, in
test mode too; the other pools keep the server's setting. With `'force_generic_plan'`, a connection
plans each named statement once and reuses that plan, which helps when planning takes longer than
running the query. A query that needs a plan for its exact values opts out in a transaction with
`SET LOCAL plan_cache_mode = 'force_custom_plan'`.

An `options` parameter in a connection string replaces the startup options above, because `pg` uses
the string's value instead of the pool's. A URL that sets `options` must repeat `-c jit=off` and,
for reads, `-c plan_cache_mode=...`.

Every SQL string must start with a `/* functionName */` annotation, including under test runners.
Wrap test-only fixture SQL with `allowUnannotatedQuery(sql)` to opt that one call out; value-free
opted-out SQL keeps the simple query protocol, so multi-statement fixtures still run. Do not set
`pipeline` on the shared pools; pipelining is enabled only inside `pipelineBatch()` (max 16
independent statements).

## Bounded cursors

`createBoundedCursorApi(psql)` wraps the cursor generator with a row cap, for scheduled work that must
not read an unbounded result:

```ts
const { createAsyncGeneratorFromCursor } = createBoundedCursorApi(psql)

const ids: string[] = []
for await (const row of createAsyncGeneratorFromCursor<{ id: string }>(
  sql`/* listStaleAccounts */ SELECT id FROM accounts WHERE id > ${after} ORDER BY id`,
  { batchSize: 100, maxRows: 1000, onComplete: ({ hasMore }) => reportBacklog(hasMore) },
)) {
  ids.push(row.id)
}
for (const id of ids) {
  await refresh(id)
  await saveCheckpoint(id)
}
```

The cursor holds a pooled connection until the loop ends. Collect the rows first and work on them
after, as above: slow work inside the loop can use up the pool.

It reads one row past `maxRows` to learn whether more remain, and never yields that row. `hasMore`
is false only when the read drained the query, so it stays true after an abort. `lastRow` is the
last row yielded, which the loop may have failed on: save a checkpoint after the work, as above.
`onComplete` runs once when the read ends, including after a `break` or an error, and the generator
returns the same result. It does not run when `batchSize` or `maxRows` is invalid or the query has no
annotation. If the read failed and `onComplete` throws too, the caller gets the read error, with the
other as its `cause` if the read error is an `Error` that has none yet. A capped query cannot have a
comment after a closing semicolon. `resolveCursorOptionsFromQueryOptions()` keeps a cursor read on
the caller's transaction.

`createPsql({ onBeforeQuery })` observes cursor reads too, just before each cursor opens.

## Migrations

```ts
await psql.runMigrations('./migrations')
```

Fixed SQL files run in filename order. Every ledger row has a checksum from its first application;
before applying new files, reruns fail if an applied file is absent, its recorded checksum is
missing, or its checksum differs from the file. `MigrationFileMissingError` identifies the
missing applied file through its `migration` property. Pass an options object for
custom logging, for example `{ logger: console }`. Concurrent index builds use
`-- migration-mode: online`. Extensions default to `pgcrypto`; pass
`migrationExtensions` to `createPsql()` to change that. pgvector type parsers are opt-in via
`vector: true`.

`createPsql()` is synchronous, so a module can export its result without top-level `await`.
With `vector: true`, the pgvector type lookup runs on the first connection from any pool, and
connections wait for it; a failed lookup is reported to `errorHandler`, not thrown.

`.mts` migrations are imported by path at run time. Bundled builds that cannot do that, such as
`bun build --compile`, can pass `migrationModules`, which maps a migration file name to its
already-imported module. Matching files use that module; others are still imported by path.

```ts
import * as addUsers from './migrations/0002-add-users.mts'

await psql.runMigrations('./migrations', { migrationModules: { '0002-add-users.mts': addUsers } })
```

If an online `CREATE INDEX CONCURRENTLY IF NOT EXISTS` previously failed and left an invalid
index, the runner verifies its complete PostgreSQL definition and catalog safety state before
dropping and rebuilding only that exact ordinary index. Valid matching indexes are preserved;
anything ambiguous, protected, active, or mismatched fails closed and does not record the
migration. The advisory lock coordinates runners, not external DBA DDL, so concurrent manual DDL
remains an operator boundary.
Explicit `TABLESPACE` clauses are rejected before DDL because a catalog-equivalent default
tablespace cannot be proven from deparsed SQL.
Explicit opclass and collation clauses are likewise rejected before DDL because PostgreSQL may
omit their default forms from `pg_get_indexdef()`.
Exact partial-index predicate verification uses a transaction-local temporary view so PostgreSQL
can resolve casts and operators in the target table's type context. The migration role therefore
requires the database's `TEMPORARY` privilege when an unledgered partial index is verified.

To run product views or config-driven steps in the same advisory lock as SQL migrations:

```ts
await psql.withMigrationSession(async (client) => {
  await psql.runMigrations('./migrations', { client, logger: console })
  await psql.write('/* dropLegacy */ DROP TABLE IF EXISTS leftover', { client })
})
```

## Post-commit actions

`createPostCommitActions({ reportError })` returns `{ own, register, withTransactionOptions }` for
side effects that must run only after a transaction commits. `own(await psql.beginTransaction())`
(optionally `own(transaction, wrappedQuery)` when the application decorates the query) makes
`register(query, action)` valid on it; actions run after `commit()`, are reported through
`reportError` when they fail without skipping siblings, and are dropped on rollback or disposal.
Route nested `psql.withTransactionOptions` calls through the returned `withTransactionOptions(run,
options, handler, wrapQuery?)`: actions registered in a nested scope move to the owner only if the
scope resolves.

## Error predicates

Each narrows a `pg` error or a plain `{ code }` object to one SQLSTATE. None looks at `cause`.

| Predicate                                      | SQLSTATE |
| ---------------------------------------------- | -------- |
| `isUniqueViolation(error, ...constraints)`     | `23505`  |
| `isForeignKeyViolation(error, ...constraints)` | `23503`  |
| `isCheckViolation(error, ...constraints)`      | `23514`  |
| `isSerializationFailure(error)`                | `40001`  |
| `isDeadlockDetected(error)`                    | `40P01`  |
| `isLockNotAvailable(error)`                    | `55P03`  |

With constraint names, the first three match only a violation of one of them.

## Keyset pages

`executeHandlerWithKeysetPages({ batchSize, maxRows, readPage, handler })` walks a table in batches
without holding a connection while `handler` works. `readPage(after, limit)` returns the next `limit`
rows that sort after `after`, ordered by a unique key. A shorter page ends the walk, so return fewer
rows only when no more remain; `limit` can be `batchSize + 1`. The walk resolves to
`{ hasMore, lastRow? }`: when `hasMore` is true, `maxRows` was reached, and `lastRow` is where the
next run starts.
`readKeysetPages` is the same walk as an async generator.

## Config-driven migrations

`runConfigDriven(folder, { target, logger?, lockTimeoutMs?, maxAttempts?, waitForRetry?, readFile?,
reportError? })` runs the `.sql`/`.mts` files of a folder in filename order, each as grouped
transactions with `SET LOCAL lock_timeout`; `VALIDATE CONSTRAINT` statements get their own
transaction. A file that hits a deadlock or lock timeout is replayed whole (default 3 attempts), so
the SQL must be idempotent. `target` is `{ writer }` (a caller-held session, for example inside
`withMigrationSession`) or `{ beginTransaction }`. Call `loadSqlParserModule()` first.
`runConfigDrivenStatementsInTransaction(sql, target, options?)` is the per-file step.

## Schema snapshots

The explicit `@vouchington/postgres/pg-schema-snapshot` subpath reads PostgreSQL catalogs, builds a
stable structural snapshot, renders Markdown reference files, and detects index renames. It accepts
an injected query function, so the application owns its pools and schema policy.

Named table definitions spanning multiple lines render as fenced SQL blocks, preserving their
SQL through Markdown formatting. Single-line definitions remain inline code.

```ts
import { buildSchemaSnapshot, readSchemaCatalog } from '@vouchington/postgres/pg-schema-snapshot'

const catalog = await readSchemaCatalog((sql) => psql.read(sql))
const snapshot = buildSchemaSnapshot(catalog, {
  partitionPolicies: new Map(),
  unboundedUnpartitionedTables: new Set(),
})
```

`writeSchemaSnapshot()` and `generateSchemaSnapshot()` keep JSON at `root/schema.json` and
Markdown at `root/markdown` by default. Pass `markdownRoot` to place the Markdown tree in a separate,
dedicated directory; relative roots resolve from the working directory, and Markdown map paths
remain relative to the chosen directory. Both the JSON
root and an explicitly supplied Markdown root must already exist. Generated descendants are
created as needed, and symlinked roots, components, and output files are rejected.
The Markdown directory must not equal or contain the JSON root, including through physical
directory aliases and mount aliases. It must also stay outside the reserved `root/schema.json`
and `root/schema.md` paths; these reserved outputs cannot be directories. A preflight traversal
checks the selected tree by directory identity, skips symlink leaves, and rejects repeated directory
aliases before any formatting or writing. An explicitly selected `root/markdown` remains valid.
`generateSchemaSnapshot()` rebases and URL-encodes its index link to the actual JSON file,
and on Windows automatic links require the same drive or share. Cross-drive automatic links
are rejected before formatting or writing; applications can supply their own cross-volume or remote link target
through standalone rendering and `writeSchemaSnapshot()`.
standalone `renderSchemaMarkdown()` accepts an optional `schemaJsonPath` link target and defaults
to `../schema.json`.

Check mode validates both outputs without writing. Update mode removes orphaned files only from
the selected Markdown tree, plus the legacy `root/schema.md`; it does not migrate or clean a former
Markdown location. The application owns moving previously generated files when changing roots.

## Views and query telemetry

- `@vouchington/postgres/views` — `runViews({ folder, writer, generated })` applies `.sql` files
  and optional generated sources (`readonly GeneratedViewSource[]`, each with a `name` and an
  already-built `sql` string) together in filename order. Equal names keep files first and
  generated sources in input order. The name is also used in diagnostics. Callers own generating
  and validating their SQL. Pass `withTransaction` to apply each source atomically on each
  attempt. By default the runner retries failed sources while a pass makes progress, allowing
  dependencies across sources. `forced` first drops views declared by either source kind with
  restricted drops. Call `loadSqlParserModule()` before `runViews` or `extractViewDeclarations`.
  `refreshMaterializedView({ pool, viewName, allowedViews })` refreshes concurrently under a
  session advisory lock with an injected allowlist.
- `@vouchington/postgres/query-telemetry` — `createQueryTimingRecorder({ emit })` builds an
  `onQueryTiming` handler that samples and emits records, and names slow failing queries on stderr
  in test environments. `runWithQueryCompletionDiagnostics` and `observeQueryCompletion` capture
  query settlement for a scope. `createSharedDbScopeObserver({ key, tables })` is a
  process-global, test-installable observer for scope-bounded service calls; the application owns
  the operation-to-table vocabulary and the keyset-read payload (third type parameter, built with
  `SharedDbKeysetRead<Start, Completed>`). `createQueryProfiles({ registryKey?, excludedFromRepeats?, isDetached? })`
  returns `observe` (pass to `createQueryTimingRecorder({ observe })`),
  `createRequestQueryProfile()` and `runIndependentWorker(identity, handler, onOwnedProfile?)`,
  which capture every query per request or job into an async-local scope and summarize total
  queries, serial depth (`summarizeRequestQueries`, `computeSerialDepth`) and repeated
  annotations. The registry key defaults to a package-owned `Symbol.for` and is global so separate
  module graphs share it; the package's own transaction-control annotations are excluded from
  repeats, and `excludedFromRepeats` adds more. `isDetached` is evaluated as each statement is
  observed (typically reading the application's own `AsyncLocalStorage` flag for background work
  the request never waits on); a detached statement records `detached: true`, still counts in
  `totalQueries`, and is excluded from repeats and serial depth. A throwing predicate counts as
  not detached. Thresholds and baselines stay in the application.
- `createQueryCapture({ reportError? })` records query text and values for tests and plan checks. Create
  one per process, pass its `captureQuery` to `createPsql({ onBeforeQuery })`, and wrap transaction
  queries with `captureTransactionQuery(query)`. `runWithCapturedQueries(handler)` records only the
  handler's async context and returns `result`, `queries`, `completedTransactions` and
  `completionDrain`, which settles only when every wrapped query has; concurrent captures stay
  separate. `enable()`, `disable()`, `getQueries()` and
  `clear()` control a process-wide capture, which a scoped one takes precedence over.
  `runWithSingleQueryCapture(handler)` records a query once when both the wrapper and the hook see
  it. Both captures start off, and `captureQuery` then returns without reading the query.
- `createPoolStatsSampler({ pools, emit, intervalMs?, reportError?, schedule? })` samples
  `pg.Pool` counters per named pool (`{ pool, max }`) on an unref'd interval and calls
  `emit(stats, sampledAt)`; `start()`, `stop()`, `sample()` and async disposal. Metric names,
  enablement and the interval are the caller's.

## Partitions

Explicit subpaths keep the root focused. Partition parents and their table names are always
injected by the application; nothing here knows a product schema.

```ts
import { cleanupMonthlyPartitions, createMonthlyPartitions } from '@vouchington/postgres/partitions'

const tables = [{ table: 'crawls', retentionDays: 30, futureMonths: 2, dropPriority: 1 }]
await createMonthlyPartitions(psql.write, { tables })
await cleanupMonthlyPartitions({
  query: psql.write,
  tables,
  startTransaction: () => psql.beginTransaction(),
  reportError: (error) => logger.error(error),
  // Referential actions DROP does not fire run here, inside the retirement transaction.
  beforeDetach: async (query, partition) => {},
})
```

- `@vouchington/postgres/partitions` — UUIDv7 range bounds, monthly and default partition SQL,
  partition-name parsing, expiry selection, and per-partition transactional retirement. Each
  partition retires in its own transaction; a failure is reported and the rest continue. `reportError` may be async and is awaited.
  A child is dropped only when its `pg_get_expr(relpartbound)` range matches the month in its
  name (`expectedMonthlyPartitionBound`); mismatches are skipped and reported by
  `cleanupMonthlyPartitions`. `listManagedMonthlyPartitions` rows now include `partition_bound`.
- `getPartitionStatus({ query, resolveRefusals? })` lists every partition child with its size,
  grouped by parent table; the injected `resolveRefusals(rows)` maps partition names to a drop
  refusal reason (retention policy and holds stay in the application).
- `@vouchington/postgres/catalog-guarded-ddl` — idempotent `ADD CONSTRAINT ... NOT VALID` plus
  `VALIDATE CONSTRAINT` blocks guarded by `pg_constraint`, with lock-then-recheck serialization.

## Transaction advisory locks

`createTransactionLockOnce({ namespace, annotation })` returns `{ lock, markHeld }`. `lock(query, ids)`
normalizes (lower-case by default), deduplicates and sorts the ids, skips ids already held on that
transaction query object, and takes the rest with one
`pg_advisory_xact_lock(hashtextextended(namespace || id, 0))` statement that locks in sorted order.
Nothing is sent when every id is already held.

```ts
const topicLocks = createTransactionLockOnce({
  namespace: 'topic-merge:',
  annotation: 'lockTopicMerge',
})
await psql.withTransaction(async (query) => {
  await Promise.all([topicLocks.lock(query, [a, b]), topicLocks.lock(query, [b, c])])
})
```

Calls on one query object are serialized, so concurrent calls send each statement once, in
submission order. Ids are recorded as held only after the statement succeeds, and a failed
acquisition rejects only its own caller; later calls still run. `markHeld(query, ids)` records ids
without locking, for rows the transaction just inserted. Pass `acquire(query, ids)` to run a custom
statement over the sorted, not-yet-held ids; return the ids it actually locked (including any it
expanded to), or nothing to mark the requested ids.

Contract: never reuse a query object to lock again after rolling back a savepoint taken on it. The
held set cannot see the rollback, so a lock released by it would be treated as still held.

Lock order is JavaScript string order of the normalized ids. Pass every id for a namespace in one
canonical form, and make any other code that takes the same namespace keys acquire them in the
same order, or the two can deadlock. Lower-case canonical UUIDs (the default normalization) sort
the same way as PostgreSQL's `uuid` ordering, so SQL that orders by a `uuid` column is compatible.

## Conventions

- UUIDv7 primary keys
- Every foreign key declares `ON DELETE`
- No `OFFSET` — use application cursors
- Authorization is application-layer; this runtime does not enable RLS

## Test helpers

Import `@vouchington/postgres/testing` only in tests. It provides query failure injection,
read routing observation, session diagnostics and lock witnesses for real `pg` clients.
The entry point has no test framework dependency. Keep all instrumentation of the same pool
on one installed copy of this entry point so overlapping operations share the same queue.
Use `runPoolObservationExclusively` for custom observations. Nesting observations is rejected.

For a single lock wait, pass the test runner's cleanup registrar (such as Vitest's
`onTestFinished`) as `registerCleanup` in the options to `withTestOwnedPostgresWait`.
For several waits, pass the registrar as the second argument to
`createTestPostgresMultiWait(pools, registerCleanup)` and dispose the owner with
`await using`. Supply a separate observer pool with room for each concurrent witness.
Use an isolated PostgreSQL test instance where the role can set `log_lock_waits` and
`deadlock_timeout`. These helpers change session settings and restore them before release.
