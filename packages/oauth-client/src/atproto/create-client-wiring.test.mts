import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  clientOptions: [] as Array<Record<string, unknown>>,
  resolverOptions: [] as Array<{
    safeFetch: (input: string, init?: RequestInit) => Promise<Response>
  }>,
}))

vi.mock('@atproto/oauth-client-node', () => ({
  NodeOAuthClient: class {
    constructor(options: Record<string, unknown>) {
      mocks.clientOptions.push(options)
    }
  },
}))
vi.mock('@atproto-labs/handle-resolver-node', () => ({
  AtprotoHandleResolverNode: class {
    constructor(options: { safeFetch: (input: string, init?: RequestInit) => Promise<Response> }) {
      mocks.resolverOptions.push(options)
    }
  },
}))

const { createAtprotoOAuthClient } = await import('./create-client.mts')

const base = {
  clientMetadata: {} as never,
  keyset: {} as never,
  stateStore: {} as never,
  sessionStore: {} as never,
}

describe('createAtprotoOAuthClient wiring', () => {
  beforeEach(() => {
    mocks.clientOptions.length = 0
    mocks.resolverOptions.length = 0
  })

  it('passes stores, metadata, and keyset to the SDK and omits an absent requestLock', () => {
    createAtprotoOAuthClient({ ...base, fetch: vi.fn() as never })
    const [options] = mocks.clientOptions
    expect(options).toMatchObject({ ...base })
    expect(options).not.toHaveProperty('requestLock')
    expect(typeof options?.fetch).toBe('function')
    expect(options?.safeFetch).toBe(options?.fetch)
  })

  it('passes the requestLock through', () => {
    const requestLock = vi.fn()
    createAtprotoOAuthClient({ ...base, fetch: vi.fn() as never, requestLock })
    expect(mocks.clientOptions[0]?.requestLock).toBe(requestLock)
  })

  it('gives the handle resolver a guarded fetch, with the operation signal applied', async () => {
    const fetch = vi.fn(async () => new Response('did:plc:abc'))
    const operation = new AbortController()
    createAtprotoOAuthClient({ ...base, fetch: fetch as never, operationSignal: operation.signal })
    const [resolver] = mocks.resolverOptions
    const init: RequestInit = { redirect: 'error' }
    await expect(resolver!.safeFetch('http://bsky.social/handle', init)).rejects.toThrow('protocol')
    expect(fetch).not.toHaveBeenCalled()

    await resolver!.safeFetch('https://bsky.social/handle', init)
    const [url, sent] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://bsky.social/handle')
    expect(sent.redirect).toBe('error')
    expect(sent).toHaveProperty('dispatcher')
    expect(sent.signal!.aborted).toBe(false)
    operation.abort()
    expect(sent.signal!.aborted).toBe(true)
  })
})
