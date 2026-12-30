# @vouchington/oauth-client

OAuth client building blocks that need third-party dependencies. The `/atproto` subpath wraps
`@atproto/oauth-client-node` and runs on Node and Bun. Zero-dependency OAuth helpers (PKCE, popup flow,
provider redemption, ID-token verification) live in `@vouchington/utils`.

`@atproto/oauth-client-node` is a peer dependency because its store types appear in this
package's public API.

Compatibility: the next release (0.5.0) requires `@atproto/oauth-client-node` `^0.7.0`, whose client
no longer has a public `fetch`. The 0.4.x line is the one for `@atproto/oauth-client-node` 0.6.

```ts
import { createAtprotoOAuthClient, parseEcKeyset } from '@vouchington/oauth-client/atproto'

const keyset = await parseEcKeyset({
  env: process.env.ATPROTO_PRIVATE_KEYS_B64 ?? '',
  mode: 'production',
})

const client = createAtprotoOAuthClient({
  clientMetadata, // your metadata document, including the public jwks
  keyset,
  stateStore,
  sessionStore,
  fetch: guardedFetch,
})
```

- `parseEcKeyset({ env, mode, fallbackKey?, envName? })` reads base64 JSON as an array of JWKs, a
  `{ keys }` document, or a single JWK. Keys must be EC P-256 private keys (`ES256` when `alg` is
  set) with a unique `kid`. Production requires `env`. Outside production an empty `env` uses the
  `fallbackKey` you inject; the package ships no key. Results are memoized per mode, name, env
  value, and fallback key. `envName` only appears in error messages.
- `createAtprotoOAuthClient({ clientMetadata, keyset, stateStore, sessionStore, fetch,
  operationSignal?, requestLock? })` builds a `NodeOAuthClient`. Every request goes through your
  `fetch` behind a guard that rejects loopback and other non-unicast addresses, on each redirect
  hop and after DNS resolution. It resolves hostnames with a DNS resolver (2-second timeout, 2
  tries), not `dns.lookup`, so `/etc/hosts` entries and search domains do not apply.
  The guard is an undici `dispatcher`, so your `fetch` must honor that init option, or replace it
  with a proxy that enforces the destination policy itself. Bun's global `fetch` ignores it, and
  so does the built-in that Bun substitutes for a plain `undici` import; passing either throws. On
  Bun, pass the `fetch` from `undici/index.js`, which is the installed package.
  `operationSignal` is combined with each request's own signal. Without `requestLock` the SDK uses
  an in-process lock, so supply one if several processes refresh the same session.

The client metadata document, state and session stores, egress policy, and persistence stay in the
application.
