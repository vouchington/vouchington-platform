import { AsyncLocalStorage } from 'node:async_hooks'

import type { QueryExecutor, QueryInput, QueryValues } from '../types.mts'
import type { QueryCompletionListener } from './completion-audience.mts'
import {
  executedValues,
  observeQueryCompletion,
  reportQueryCaptureFailure,
  runWithQueryCompletionDiagnostics,
  type QueryCompletionDiagnosticsOptions,
} from './query-completion.mts'

export interface CapturedQuery {
  text: string
  values: readonly unknown[]
  /** `Date.now()` when the query was recorded, just before it ran. */
  timestamp: number
}

export interface QueryCaptureContext {
  /** Receives each transaction query as it settles, until the handler ends. Returns an unsubscribe. */
  subscribe: (listener: QueryCompletionListener) => () => void
}

export type QueryCapture = ReturnType<typeof createQueryCapture>

/**
 * Records the queries an application runs, for tests and plan checks. A scoped capture records one
 * async context; a process-wide capture records everything outside a scoped one. Both start off, and
 * the hooks then return without reading the query. Create one per process and share it.
 */
export function createQueryCapture(options: QueryCompletionDiagnosticsOptions = {}) {
  let enabled = false
  let processQueries: CapturedQuery[] = []
  const scopes = new AsyncLocalStorage<{ active: boolean; queries: CapturedQuery[] }>()
  const singleCaptures = new AsyncLocalStorage<{ captured: boolean }>()
  const wrappedQueries = new WeakSet<QueryExecutor>()

  /** The list that takes the caller's queries. A finished scope never falls back to the process's. */
  function activeQueries(): CapturedQuery[] | undefined {
    const scope = scopes.getStore()
    if (scope) return scope.active ? scope.queries : undefined
    return enabled ? processQueries : undefined
  }

  /** Pass to `createPsql({ onBeforeQuery })`. Throws what reading the query throws. */
  function captureQuery(input: QueryInput, values?: QueryValues): void {
    const queries = activeQueries()
    if (!queries) return
    const single = singleCaptures.getStore()
    if (single?.captured) return
    if (single) single.captured = true
    const query = readQuery(input, values)
    if (query) queries.push({ ...query, timestamp: Date.now() })
  }

  /**
   * Wraps a transaction query so it is recorded and its completion observed. Wrapping a wrapper
   * returns it unchanged. Inside `runWithCapturedQueries` a failure to record is reported and the
   * query still runs; outside it, the failure is thrown and the query does not run.
   */
  function captureTransactionQuery<Query extends QueryExecutor>(query: Query): Query {
    if (wrappedQueries.has(query)) return query
    const wrapper = new Proxy(query, {
      apply(target, thisArgument, args: Parameters<QueryExecutor>) {
        try {
          captureQuery(args[0], args[1])
        } catch (err) {
          if (!reportQueryCaptureFailure(err)) throw err
        }
        const pending: ReturnType<QueryExecutor> = Reflect.apply(target, thisArgument, args)
        observeQueryCompletion(target, args, pending)
        return pending
      },
    })
    wrappedQueries.add(wrapper)
    return wrapper
  }

  /**
   * Records only the queries of the handler's async context, in place of the process-wide capture.
   * Queries that run after the handler ends are left out. A query whose values cannot be copied is
   * reported and left out.
   */
  async function runWithCapturedQueries<Result>(
    handler: (context: QueryCaptureContext) => Promise<Result>,
  ) {
    const scope = { active: true, queries: [] as CapturedQuery[] }
    const { result, ...diagnostics } = await runWithQueryCompletionDiagnostics(async (context) => {
      let handled: Awaited<Result>
      try {
        handled = await scopes.run(scope, () => handler({ subscribe: context.subscribe }))
      } finally {
        scope.active = false
      }
      context.deactivate()
      const queries = scope.queries.flatMap((query) => {
        try {
          return [{ ...query, values: [...query.values] }]
        } catch (err) {
          context.report(err)
          return []
        }
      })
      return { result: handled, queries }
    }, options)
    return { ...result, ...diagnostics }
  }

  /**
   * Records at most one query for the handler, for a query method whose query passes both a wrapped
   * transaction query and the pool's hook. A nested call counts on its own, so its query is not lost.
   * Without an active capture it only calls the handler.
   */
  function runWithSingleQueryCapture<Result>(handler: () => Result): Result {
    if (!activeQueries()) return handler()
    return singleCaptures.run({ captured: false }, handler)
  }

  return {
    captureQuery,
    captureTransactionQuery,
    runWithCapturedQueries,
    runWithSingleQueryCapture,
    /** Starts the process-wide capture with an empty list. */
    enable(): void {
      enabled = true
      processQueries = []
    },
    /** Stops the process-wide capture and keeps what it recorded. */
    disable(): void {
      enabled = false
    },
    /** The queries of the process-wide capture. Their values are the caller's own, not copies. */
    getQueries: (): CapturedQuery[] => [...processQueries],
    clear(): void {
      processQueries = []
    },
  }
}

function readQuery(input: QueryInput, values: unknown): Omit<CapturedQuery, 'timestamp'> | null {
  const text: unknown = typeof input === 'string' ? input : input.text
  return typeof text === 'string' ? { text, values: executedValues(input, values) } : null
}
