import type { LookupFunction } from 'node:net'
import {
  DEFAULT_FORBIDDEN_DOMAIN_NAMES,
  checkForbiddenDomainNamePolicy,
  checkProtocolPolicy,
  explicitRedirectCheckRequestTransform,
  extractUrl,
  fetchMaxSizeProcessor,
  forbiddenDomainNameRequestTransform,
  protocolCheckRequestTransform,
  timedFetch,
  type Fetch,
} from '@atproto-labs/fetch'
import {
  checkUnicastPolicy,
  createSafeFetch,
  createUnicastFetch,
  createUnicastLookup,
  type UrlCheck,
} from '@atproto-labs/fetch-node'
import { pipe } from '@atproto-labs/pipe'
// The alias keeps Bun from replacing the package with its built-in `undici`.
import { Agent } from 'undici_v8'

const HANDLE_TIMEOUT_MS = 3_000
const HANDLE_MAX_BYTES = 10 * 1024
const HANDLE_PROTOCOLS = {
  'about:': false,
  'data:': false,
  'file:': false,
  'http:': false,
  'https:': { allowCustomPort: false },
} as const

export interface GuardedFetches {
  /** For the SDK's token, PAR and discovery requests. */
  fetch: Fetch
  /** For handle resolution, where the user picks the host. */
  handleFetch: Fetch
}

/**
 * Wraps the injected fetch so it refuses non-unicast destinations, on every redirect hop and
 * after DNS resolution. `fetch-node` picks its undici `Agent` from `process.versions.undici` and
 * throws when that is missing, as on Bun, so there the same policy runs on our own `Agent`.
 */
export function createGuardedFetches(fetch: Fetch, lookup?: LookupFunction): GuardedFetches {
  const lookupOptions = lookup ? { lookup } : {}
  if (process.versions.undici) {
    return {
      fetch: createUnicastFetch({ fetch, ...lookupOptions }),
      handleFetch: createSafeFetch({
        fetch,
        ...lookupOptions,
        timeout: HANDLE_TIMEOUT_MS,
        responseMaxSize: HANDLE_MAX_BYTES,
        ssrfProtection: true,
      }),
    }
  }
  const unicastLookup = createUnicastLookup(lookupOptions)
  const forbiddenDomains = new Set(DEFAULT_FORBIDDEN_DOMAIN_NAMES)
  const checkHandleUrl: UrlCheck = (url) =>
    checkProtocolPolicy(url, HANDLE_PROTOCOLS) ??
    checkForbiddenDomainNamePolicy(url, forbiddenDomains) ??
    checkUnicastPolicy(url)
  return {
    fetch: createAgentFetch(fetch, checkUnicastPolicy, unicastLookup),
    handleFetch: pipe(
      explicitRedirectCheckRequestTransform(),
      protocolCheckRequestTransform(HANDLE_PROTOCOLS),
      forbiddenDomainNameRequestTransform(DEFAULT_FORBIDDEN_DOMAIN_NAMES),
      timedFetch(HANDLE_TIMEOUT_MS, createAgentFetch(fetch, checkHandleUrl, unicastLookup)),
      fetchMaxSizeProcessor(HANDLE_MAX_BYTES),
    ),
  }
}

function createAgentFetch(fetch: Fetch, checkUrl: UrlCheck, lookup: LookupFunction): Fetch {
  const rejectUnsafe = (url: URL) => {
    const reason = checkUrl(url)
    if (reason) throw new Error(reason)
  }
  // undici dispatches every redirect hop through the same agent, so this sees the whole chain.
  const dispatcher = new Agent({ connect: { lookup } }).compose((dispatch) => (opts, handler) => {
    rejectUnsafe(new URL(String(opts.origin)))
    return dispatch(opts, handler)
  })
  return async (input, init) => {
    // Checked up front too, because a proxying fetch replaces the dispatcher with its own.
    try {
      rejectUnsafe(extractUrl(input))
    } catch (cause) {
      throw new TypeError('fetch failed', { cause })
    }
    // The ambient RequestInit types `dispatcher` from an older undici than the installed one.
    return fetch(input, { ...init, dispatcher } as unknown as RequestInit)
  }
}

/**
 * Splits a `Request` into a URL and init. The SDK builds the runtime's own `Request`, which the
 * npm `undici` fetch does not recognize: it parses it as the URL "[object Request]". The body is
 * buffered so that it is sent with a length and survives a redirect that repeats it.
 */
export function splitRequests(fetch: Fetch): Fetch {
  return async (input, init) => {
    if (!(input instanceof Request)) return fetch(input, init)
    const body = init?.body ?? (input.body ? await input.arrayBuffer() : undefined)
    return fetch(input.url, {
      method: input.method,
      headers: input.headers,
      redirect: input.redirect,
      mode: input.mode,
      cache: input.cache,
      ...init,
      signal: init?.signal ?? input.signal,
      ...(body === undefined ? {} : { body }),
    })
  }
}
