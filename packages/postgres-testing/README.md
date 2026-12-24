# @vouchington/postgres-testing

Test-only Vitest helpers for code that uses `@vouchington/postgres`. Install it as a dev
dependency. It is separate from `@vouchington/postgres` so production installs never resolve
Vitest. Both `vitest` and `@vouchington/postgres` are required peers.

Helpers that need no test runner (pool faults, lock observers, executor faults) stay in
`@vouchington/postgres/testing`.

## Query and transaction spies

`@vouchington/postgres-testing/faults` spies on an injected `{ read }`, `{ write }`, or
`{ beginTransaction }` target. Statements are matched by a text marker, and everything else runs
for real. Each helper returns a restore function, except `observePostgresWritesForTest`, which
returns `{ writes, restore }`.

```ts
import { rejectPostgresWriteForTest } from '@vouchington/postgres-testing/faults'

const restore = rejectPostgresWriteForTest(db, '/* saveOrder */', new Error('write failed'))
try {
  await expect(saveOrder()).rejects.toThrow('write failed')
} finally {
  restore()
}
```

When instrumenting a shared pool, use `runPoolObservationExclusively` from
`@vouchington/postgres/testing` so observations run one at a time.

## Shared-database scope guard

`@vouchington/postgres-testing/shared-db-scope-guard` fails tests whose shared-database calls omit
an owned ID list, keyset cursor, transaction reservation, or proven owned keyset read.

Pass the same logical `database` name to the guard and the runner. It namespaces process-global
registries, so they survive `vi.resetModules()` and stay separate for each database.

```ts
import {
  configureTestPostgresSessions,
  createSharedDbScopeGuard,
  createSharedDbScopeGuardRunner,
  getSharedOwnedKeysetReadPolicy,
} from '@vouchington/postgres-testing/shared-db-scope-guard'

const keysetPolicy = getSharedOwnedKeysetReadPolicy({
  database: 'myapp',
  operation: 'searchInbox',
  table: 'inbox_items',
})
const guard = createSharedDbScopeGuard({
  database: 'myapp',
  idsOnlyOperations: ['searchInbox'],
  reservableOperations: [{ operation: 'cleanupCursors', table: 'cursor_table' }],
  policies: [keysetPolicy],
})

// In a Vitest setup file:
configureTestPostgresSessions(process.env, { extraSettings: { 'hnsw.ef_search': 1000 } })
guard.installObserver()

// In a Vitest runner file:
export default createSharedDbScopeGuardRunner({ database: 'myapp' })
```

The guard does not intercept queries. It checks only the calls that the application reports, so
report each guarded service call under the guard's `observerKey`:

```ts
import {
  createSharedDbScopeObserver,
  sharedDbIdsScope,
} from '@vouchington/postgres/query-telemetry'

const observer = createSharedDbScopeObserver({
  key: 'myapp.shared-db-scope-observer', // the default `guard.observerKey`
  tables: { searchInbox: 'inbox_items' },
})

observer.observe('searchInbox', sharedDbIdsScope(ids))
```

Transaction reservations and keyset fixtures do not work in concurrent tests (`it.concurrent`, or a
`describe` or config that makes tests concurrent). Vitest cannot say which of the overlapping tests is
running, so registering one there throws. Calls scoped by IDs or a cursor still work.

An `observerKey` belongs to one `database`. Creating a guard with a key that another database already
uses throws, because the two guards would receive each other's events.
