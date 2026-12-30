import { NodeOAuthClient, type NodeOAuthClientOptions } from '@atproto/oauth-client-node'
import type { Fetch } from '@atproto-labs/fetch'
import { AtprotoHandleResolverNode } from '@atproto-labs/handle-resolver-node'
import { createGuardedFetches, splitRequests } from './guarded-fetch.mts'

export interface AtprotoOAuthClientOptions {
  clientMetadata: NodeOAuthClientOptions['clientMetadata']
  keyset: NonNullable<NodeOAuthClientOptions['keyset']>
  stateStore: NodeOAuthClientOptions['stateStore']
  sessionStore: NodeOAuthClientOptions['sessionStore']
  /**
   * Egress-guarded transport for every request. It must honor undici's `dispatcher` init option,
   * or replace it with a proxy that enforces the destination policy itself.
   */
  fetch: Fetch
  /** Aborts every outbound request in addition to each request's own signal. */
  operationSignal?: AbortSignal
  /** Cross-process lock for session refresh; the SDK falls back to an in-process lock. */
  requestLock?: NodeOAuthClientOptions['requestLock']
}

/** Bun has two such fetches: the global one, and the built-in it substitutes for `undici`. */
function ignoresDispatcher(fetch: Fetch): boolean {
  if (process.versions.undici) return false
  const builtin = process.getBuiltinModule('undici') as { fetch?: unknown } | undefined
  return fetch === globalThis.fetch || fetch === builtin?.fetch
}

/**
 * Builds the SDK client. Every request, including handle resolution, goes through the injected
 * fetch behind a guard that rejects non-unicast destinations.
 */
export function createAtprotoOAuthClient(options: AtprotoOAuthClientOptions): NodeOAuthClient {
  const { operationSignal } = options
  if (ignoresDispatcher(options.fetch)) {
    throw new TypeError(
      "This runtime's own fetch ignores the undici dispatcher that blocks private addresses; pass the fetch from undici/index.js",
    )
  }
  const injectedFetch = splitRequests(options.fetch)
  const baseFetch: Fetch = async (input, init) => {
    if (!operationSignal) return injectedFetch(input, init)
    // A Request carries its own signal; keep it when init does not override it.
    const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    return injectedFetch(input, {
      ...init,
      signal: requestSignal ? AbortSignal.any([requestSignal, operationSignal]) : operationSignal,
    })
  }
  const guarded = createGuardedFetches(baseFetch)
  return new NodeOAuthClient({
    clientMetadata: options.clientMetadata,
    keyset: options.keyset,
    stateStore: options.stateStore,
    sessionStore: options.sessionStore,
    fetch: guarded.fetch,
    // Without this the SDK wraps `fetch` in its own guard, which throws on Bun and whose dispatcher
    // ours rejects on Node.
    safeFetch: guarded.fetch,
    handleResolver: new AtprotoHandleResolverNode({ safeFetch: guarded.handleFetch }),
    ...(options.requestLock ? { requestLock: options.requestLock } : {}),
  })
}
