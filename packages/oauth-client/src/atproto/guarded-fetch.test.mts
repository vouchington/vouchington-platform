import type { LookupFunction } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetch as undiciFetch } from 'undici_v8'
import { createAtprotoOAuthClient } from './create-client.mts'
import { createGuardedFetches, splitRequests } from './guarded-fetch.mts'

type AnyFetch = (input: string | Request, init?: RequestInit) => Promise<Response>

const toLoopback: LookupFunction = (_hostname, options, callback) =>
  options.all
    ? callback(null, [{ address: '127.0.0.1', family: 4 }])
    : callback(null, '127.0.0.1', 4)

const messages = (error: unknown): string => {
  const found: string[] = []
  for (let current = error; current instanceof Error; current = current.cause) {
    found.push(current.message)
  }
  return found.join('\n')
}
const failure = async (promise: Promise<unknown>) =>
  messages(await promise.catch((e: unknown) => e))

function withoutRuntimeUndici() {
  const { undici: _undici, ...versions } = process.versions
  vi.stubGlobal('process', Object.create(process, { versions: { value: versions } }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe.each([
  { runtime: 'Node', setup: () => {}, transport: globalThis.fetch as AnyFetch },
  {
    runtime: 'a runtime without its own undici',
    setup: withoutRuntimeUndici,
    transport: undiciFetch as unknown as AnyFetch,
  },
])('createGuardedFetches on $runtime', ({ setup, transport }) => {
  function build(fetch: AnyFetch) {
    setup()
    const guarded = createGuardedFetches(fetch as never, toLoopback)
    return { fetch: guarded.fetch as AnyFetch, handleFetch: guarded.handleFetch as AnyFetch }
  }

  it('rejects a literal loopback address before calling the injected fetch', async () => {
    const injected = vi.fn<AnyFetch>()
    const guarded = build(injected)
    const reason = 'Hostname is a non-unicast address'
    expect(await failure(guarded.fetch('http://127.0.0.1/token'))).toContain(reason)
    expect(await failure(guarded.fetch(new Request('http://[::1]/token')))).toContain(reason)
    expect(injected).not.toHaveBeenCalled()
  })

  it('rejects a hostname that resolves to loopback', async () => {
    const guarded = build(transport)
    const reason = 'Hostname resolved to non-unicast address'
    expect(await failure(guarded.fetch('http://pds.example.org/token'))).toContain(reason)
  })

  it('rejects a later hop to loopback', async () => {
    // The injected fetch sends the guarded dispatcher to loopback, as following a redirect does.
    const guarded = build((_input, init) => transport('http://127.0.0.1:8099/', init))
    const reason = 'Hostname is a non-unicast address'
    expect(await failure(guarded.fetch('https://pds.example.org/'))).toContain(reason)
  })

  // example.org is on the forbidden list, so these use a hostname that is not.
  it.each([
    ['plain HTTP', 'http://bsky.social/', 'protocol'],
    ['a custom port', 'https://bsky.social:8443/', 'port'],
    ['a forbidden domain', 'https://example.com/', 'Forbidden hostname'],
  ])('rejects handle resolution over %s', async (_name, url, reason) => {
    const injected = vi.fn<AnyFetch>()
    expect(await failure(build(injected).handleFetch(url, { redirect: 'error' }))).toContain(reason)
    expect(injected).not.toHaveBeenCalled()
  })

  it.each([
    ['at a private address', 'https://10.0.0.1/', 'Hostname is a non-unicast address'],
    ['resolving to loopback', 'https://bsky.social/', 'Hostname resolved to non-unicast address'],
  ])('rejects handle resolution %s', async (_name, url, reason) => {
    const guarded = build(splitRequests(transport as never) as AnyFetch)
    expect(await failure(guarded.handleFetch(url, { redirect: 'error' }))).toContain(reason)
  })

  it('requires handle resolution to choose a redirect mode', async () => {
    const injected = vi.fn<AnyFetch>()
    expect(await failure(build(injected).handleFetch('https://bsky.social/'))).toContain('redirect')
    expect(injected).not.toHaveBeenCalled()
  })

  it('returns a small handle response and rejects an oversized one', async () => {
    const reply = (size: number) =>
      build(async () => new Response('x'.repeat(size))).handleFetch('https://bsky.social/', {
        redirect: 'error',
      })
    expect(await (await reply(10)).text()).toHaveLength(10)
    await expect(reply(10 * 1024 + 1).then((response) => response.text())).rejects.toThrow()
  })
})

describe('splitRequests', () => {
  const capture = () => {
    const sent: Array<[unknown, RequestInit | undefined]> = []
    const fetch = splitRequests((async (input: unknown, init?: RequestInit) => {
      sent.push([input, init])
      return new Response()
    }) as never) as AnyFetch
    return { fetch, sent }
  }

  it('sends a Request as a URL and init', async () => {
    const { fetch, sent } = capture()
    const headers = { dpop: 'proof' }
    await fetch(
      new Request('https://pds.example.org/token', {
        method: 'POST',
        headers,
        body: 'grant',
        redirect: 'error',
        mode: 'same-origin',
      }),
    )
    const [url, init] = sent[0]!
    expect(url).toBe('https://pds.example.org/token')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', mode: 'same-origin' })
    expect(new Headers(init!.headers).get('dpop')).toBe('proof')
    expect(new TextDecoder().decode(init!.body as ArrayBuffer)).toBe('grant')
  })

  it('lets init override the Request and omits an absent body', async () => {
    const { fetch, sent } = capture()
    const signal = new AbortController().signal
    await fetch(new Request('https://pds.example.org/a'), { signal })
    expect(sent[0]![1]!.signal).toBe(signal)
    expect(sent[0]![1]).not.toHaveProperty('body')
    await fetch(new Request('https://pds.example.org/b', { method: 'PUT', body: 'old' }), {
      method: 'POST',
      body: 'new',
    })
    expect(sent[1]![1]!.method).toBe('POST')
    expect(sent[1]![1]!.body).toBe('new')
  })
})

describe('createAtprotoOAuthClient without a runtime undici', () => {
  it('refuses the global fetch, which would ignore the guard', () => {
    withoutRuntimeUndici()
    expect(() => createAtprotoOAuthClient({ fetch: globalThis.fetch } as never)).toThrow(
      'ignores the undici dispatcher',
    )
  })

  it("refuses the runtime's built-in undici fetch, which would ignore it too", () => {
    withoutRuntimeUndici()
    const builtin = { fetch: vi.fn() }
    vi.spyOn(process, 'getBuiltinModule').mockReturnValue(builtin as never)
    expect(() => createAtprotoOAuthClient({ fetch: builtin.fetch } as never)).toThrow(
      'ignores the undici dispatcher',
    )
  })
})
