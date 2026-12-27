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
  const singleCaptures = new AsyncLocalStorage<{ capturedIn?: CapturedQuery[] }>()
  const wrappedQueries = new WeakSet<QueryExecutor>()

  /** The list that takes the caller's queries. A finished scope never falls back to the process's. */
  function activeQueries(): CapturedQuery[] | undefined {
    const scope = scopes.getStore()
    if (scope) return scope.active ? scope.queries : undefined
    return enabled ? processQueries : undefined
  }

  function recordQuery(queries: CapturedQuery[], input: QueryInput, values: QueryValues): void {
    const single = singleCaptures.getStore()
    if (single?.capturedIn === queries) return
    const text: unknown = typeof input === 'string' ? input : input.text
    if (typeof text !== 'string') return
    const executed = executedValues(input, values)
    // The caller can reuse its array after the query, so a scoped capture keeps a copy.
    const kept = queries === processQueries ? executed : [...executed]
    queries.push({ text, values: kept, timestamp: Date.now() })
    if (single) single.capturedIn = queries
  }

  /**
   * Pass to `createPsql({ onBeforeQuery })`. Inside `runWithCapturedQueries`, a query that cannot be
   * read or copied is reported and left out; outside it, the failure is thrown.
   */
  function captureQuery(input: QueryInput, values?: QueryValues): void {
    const queries = activeQueries()
    if (!queries) return
    try {
      recordQuery(queries, input, values)
    } catch (err) {
      if (!reportQueryCaptureFailure(err)) throw err
    }
  }

  /**
   * Wraps a transaction query so it is recorded and its completion observed. Wrapping a wrapper
   * returns it unchanged. When `captureQuery` throws, the query does not run.
   */
  function captureTransactionQuery<Query extends QueryExecutor>(query: Query): Query {
    if (wrappedQueries.has(query)) return query
    const wrapper = new Proxy(query, {
      apply(target, thisArgument, args: Parameters<QueryExecutor>) {
        captureQuery(args[0], args[1])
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
   * Queries that run after the handler ends are left out. `completionDrain` settles only when every
   * wrapped query has, without a deadline.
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
      return { result: handled, queries: scope.queries }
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
    return singleCaptures.run({}, handler)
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
