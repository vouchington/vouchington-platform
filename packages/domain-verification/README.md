# @vouchington/domain-verification

Generic DNS TXT and HTTPS well-known-file verification primitives. Applications choose records,
paths, DNS providers, and secure HTTP transport policy.

## DNS TXT verification

```ts
import { hasDnsTxtRecord } from '@vouchington/domain-verification'

const verified = await hasDnsTxtRecord('example.test', 'example-verification=token', {
  lookup: (hostname) => dns.resolveTxt(hostname),
})
```

`resolveTxtRecords` has a bounded timeout and retries only timeout failures. Inject `lookup` and
`clock` for custom resolvers and deterministic tests.

## MX lookup

```ts
import { DnsTimeoutError, resolveMxRecords } from '@vouchington/domain-verification'

const servers = await resolveMxRecords('example.test', {
  lookup: (hostname) => dns.resolveMx(hostname),
})
```

It uses the same timeout and retries as the TXT lookup. A `DnsTimeoutError` says nothing about the
domain, so do not cache it as "no mail servers".

## Well-known verification

```ts
import { verifyWellKnownText } from '@vouchington/domain-verification'

const verified = await verifyWellKnownText('example.test', 'token', {
  path: '/.well-known/example-verification.txt',
  transport: secureTransport,
})
```

`transport` is intentionally injected: it must enforce SSRF protection, DNS resolution and
connection pinning appropriate to the host application. The package requests only plain text,
caps the body size, and returns `null`/`false` for transport, status, or body failures.

Hostnames are ASCII DNS names only. Convert internationalized names to their ASCII (punycode) form
before calling this package; userinfo, ports, paths, query strings, and fragments are rejected.
