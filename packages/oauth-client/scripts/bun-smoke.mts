// Runs the built AT Protocol client on Bun, where `process.versions.undici` is missing and the
// global fetch ignores undici dispatchers. Unit tests run on Node and can only imitate that.
import assert from 'node:assert/strict'
import dns from 'node:dns'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fetch as undiciFetch } from 'undici_v8'
import { createAtprotoOAuthClient, parseEcKeyset } from '../dist/atproto/index.mjs'
import {
  makeJwk,
  makeMetadata,
  sessionStore,
  stateStore,
  toEnv,
} from '../src/atproto/test-helpers.mts'

assert.ok(process.versions.bun, 'run this script with Bun')

let hits = 0
const server = createServer((request, response) => {
  hits += 1
  request.resume().on('end', () => response.setHeader('connection', 'close').end('ok'))
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const keyset = await parseEcKeyset({ env: toEnv([makeJwk('smoke')]), mode: 'production' })
const build = (fetch: unknown) =>
  createAtprotoOAuthClient({
    clientMetadata: makeMetadata(keyset.publicJwks),
    keyset,
    stateStore: stateStore(),
    sessionStore: sessionStore(),
    fetch: fetch as never,
  })
const send = (fetch: unknown, input: string | Request) => {
  // The fetch the SDK sends token and PAR requests with.
  const call = build(fetch).serverFactory.options!.safeFetch as (
    input: string | Request,
  ) => Promise<Response>
  return call(input)
}
const rejects = async (promise: Promise<unknown>, reason: string) => {
  const error = await promise.then(
    () => assert.fail(`expected a rejection: ${reason}`),
    (thrown: unknown) => thrown,
  )
  const messages: string[] = []
  for (let current = error; current instanceof Error; current = current.cause) {
    messages.push(current.message)
  }
  assert.ok(messages.includes(reason), `expected "${reason}", got: ${messages.join(' <- ')}`)
}

assert.throws(() => build(globalThis.fetch), /ignores the undici dispatcher/u)
const builtinUndici = process.getBuiltinModule('undici') as unknown as { fetch: unknown }
assert.throws(() => build(builtinUndici.fetch), /ignores the undici dispatcher/u)
await rejects(send(undiciFetch, origin), 'Hostname is a non-unicast address')

dns.promises.Resolver.prototype.resolve4 = (async () => ['127.0.0.1']) as never
dns.promises.Resolver.prototype.resolve6 = (async () => []) as never
await rejects(
  send(undiciFetch, 'http://pds.example.org/'),
  'Hostname resolved to non-unicast address',
)
// A redirect hop reuses the guarded dispatcher for a new origin.
await rejects(
  send(
    (_input: string, init: Parameters<typeof undiciFetch>[1]) => undiciFetch(origin, init),
    'https://pds.example.org/',
  ),
  'Hostname is a non-unicast address',
)
assert.equal(hits, 0, 'a guarded request reached the loopback server')

// A proxying fetch drops the dispatcher. The SDK's Request must reach undici as a URL and init.
const proxied = (_input: string, init: Parameters<typeof undiciFetch>[1]) =>
  undiciFetch(origin, { ...init, dispatcher: undefined })
const response = await send(
  proxied,
  new Request('https://pds.example.org/token', { method: 'POST', body: 'grant' }),
)
assert.equal(await response.text(), 'ok')
assert.equal(hits, 1)

server.close()
console.log(`AT Protocol client guard holds on Bun ${process.versions.bun}.`)
process.exit(0)
