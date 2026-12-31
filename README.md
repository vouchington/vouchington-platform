# vouchington-platform

Opinionated, open-source runtime packages for Vouchington-style websites.

This is a pnpm monorepo. Generic libraries (Valkey, SSRF, HTTP) live in other repos. Product schema
and routes stay in the application. Packages here encode house conventions without product table or
SKU names.

## Packages

| Package                                                                            | Description                                                                          |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [`@vouchington/auth`](packages/auth)                                               | Injected WebAuthn passkey ceremony primitives                                        |
| [`@vouchington/postgres`](packages/postgres)                                       | PostgreSQL runtime, migrations, and structural schema snapshots                      |
| [`@vouchington/postgres-testing`](packages/postgres-testing)                       | Test-only Vitest spies and shared-database scope guard for PostgreSQL code           |
| [`@vouchington/playwright`](packages/playwright)                                   | Test-only Playwright browser monitoring, page helpers, and config builder            |
| [`@vouchington/vitest`](packages/vitest)                                           | Test-only Vitest diagnostics, CI reporters, timeout cap, and fixture deadlines       |
| [`@vouchington/utils`](packages/utils)                                             | Dependency-free explicit-subpath utilities, including moderation                     |
| [`@vouchington/session-jwt`](packages/session-jwt)                                 | Portable RS512 JWT primitives and UUIDv7 identifiers                                 |
| [`@vouchington/queue-errors`](packages/queue-errors)                               | glide-mq retry classification and rate-limit helpers                                 |
| [`@vouchington/worker-runtime`](packages/worker-runtime)                           | Queue selection, GlideMQ worker loading, schedules, and a Vitest harness             |
| [`@vouchington/pagination`](packages/pagination)                                   | Cursor codecs, guards, and configuration-owned query parsing                         |
| [`@vouchington/csv`](packages/csv)                                                 | BOM-safe parsing and spreadsheet-safe CSV serialization                              |
| [`@vouchington/localization`](packages/localization)                               | Browser-safe catalog contracts, selectors, and locale fallback                       |
| [`@vouchington/localization-compiler`](packages/localization-compiler)             | JSON-to-SQLite compiler, CLI resolver, and native resource helpers                   |
| [`@vouchington/html-utils`](packages/html-utils)                                   | HTML entity decoding and text helpers                                                |
| [`@vouchington/html-sanitizer`](packages/html-sanitizer)                           | Policy-injected HTML fragment sanitizer                                              |
| [`@vouchington/phone-validation`](packages/phone-validation)                       | Phone normalization and predicates                                                   |
| [`@vouchington/edge`](packages/edge)                                               | Injected Cloudflare Worker header, CSP, auth, and cache builders                     |
| [`@vouchington/uuid-v7`](packages/uuid-v7)                                         | UUIDv7 generation, validation, and date bounds                                       |
| [`@vouchington/dynamic-config`](packages/dynamic-config)                           | Role authorizer and admin view primitives for valkyries                              |
| [`@vouchington/stripe`](packages/stripe)                                           | Stripe client factory, webhook verification, event narrowing, param builders         |
| [`@vouchington/dynamic-config`](packages/dynamic-config)                           | Registry, validators, and authorized admin service over valkyries                    |
| [`@vouchington/frontmatter`](packages/frontmatter)                                 | Deterministic YAML frontmatter serialization                                         |
| [`@vouchington/email`](packages/email)                                             | React Email render helpers, style factories, catalog copy, and locale resolution     |
| [`@vouchington/oauth-client`](packages/oauth-client)                               | AT Protocol OAuth client builder and EC keyset parser                                |
| [`@vouchington/sentry`](packages/sentry)                                           | Sentry init options, data-collection policy, filters, and capture                    |
| [`@vouchington/ai`](packages/ai)                                                   | Model-call primitives: usage, pricing, JSON adapters, structured decisions           |
| [`@vouchington/aws`](packages/aws)                                                 | AWS SES/SQS/Firehose/CloudWatch command builders, Athena runner, error classifiers   |
| [`@vouchington/react-focus`](packages/react-focus)                                 | React hooks that keep the keyboard focus when a row or a dialog goes away            |
| [`@vouchington/react-unsaved-changes`](packages/react-unsaved-changes)             | React hooks that ask before unsaved form changes are lost                            |
| [`@vouchington/script-loader`](packages/script-loader)                             | Script loader, plus Turnstile, reCAPTCHA, Google, Apple and Facebook sign-in hooks   |
| [`@vouchington/mcp-server`](packages/mcp-server)                                   | MCP tool types, schema utilities, merged tools, bounded results, HTTP handler        |
| [`@vouchington/http-transport`](packages/http-transport)                           | Redirect-safe transport with injected fetch/address pinning                          |
| [`@vouchington/image-resize`](packages/image-resize)                               | Sharp transforms, file output, metadata, and negotiation                             |
| [`@vouchington/media`](packages/media)                                             | Upload validation, streams, and split S3 primitives                                  |
| [`@vouchington/wikimedia`](packages/wikimedia)                                     | Injected Wikimedia search and page-summary client                                    |
| [`@vouchington/memberships`](packages/memberships)                                 | Membership catalog, SKU grouping, and status utilities                               |
| [`@vouchington/browser-crawl`](packages/browser-crawl)                             | Injected Playwright rendered-page collection                                         |
| [`@vouchington/domain-verification`](packages/domain-verification)                 | DNS TXT and well-known verification, and MX lookup                                   |
| [`@vouchington/crawler-html`](packages/crawler-html)                               | HTML content decoding and extraction                                                 |
| [`@vouchington/embeds`](packages/embeds)                                           | Policy-injected HTML unfurl and oEmbed resolution                                    |
| [`@vouchington/rss-parser`](packages/rss-parser)                                   | RSS, Atom, and JSON feed parsing                                                     |
| [`@vouchington/rss-crawler`](packages/rss-crawler)                                 | Transport-injected feed crawling                                                     |
| [`@vouchington/robots`](packages/robots)                                           | Transport- and cache-injected robots.txt evaluation                                  |
| [`@vouchington/explain-plan`](packages/explain-plan)                               | Dev-time EXPLAIN ANALYZE capture, plan statistics, warnings, and pressure gates      |
| [`@vouchington/typed-entities`](packages/typed-entities)                           | Transaction-scoped typed entity aliases, hierarchy, and hostnames                    |
| [`@vouchington/request-contract-validation`](packages/request-contract-validation) | Caller-injected Ajv request carrier validation                                       |
| [`@vouchington/rate-limit`](packages/rate-limit)                                   | Valkyries house layer: api-server middleware and edge bindings                       |
| Package                                                                            | Description                                                                          |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------                   |
| [`@vouchington/auth`](packages/auth)                                               | Injected WebAuthn passkey ceremony primitives                                        |
| [`@vouchington/postgres`](packages/postgres)                                       | PostgreSQL runtime, migrations, and structural schema snapshots                      |
| [`@vouchington/postgres-testing`](packages/postgres-testing)                       | Test-only Vitest spies and shared-database scope guard for PostgreSQL code           |
| [`@vouchington/playwright`](packages/playwright)                                   | Test-only Playwright browser monitoring, page helpers, and config builder            |
| [`@vouchington/vitest`](packages/vitest)                                           | Test-only Vitest diagnostics, CI reporters, timeout cap, and fixture deadlines       |
| [`@vouchington/utils`](packages/utils)                                             | Dependency-free explicit-subpath utilities, including moderation                     |
| [`@vouchington/session-jwt`](packages/session-jwt)                                 | Portable RS512 JWT primitives and UUIDv7 identifiers                                 |
| [`@vouchington/queue-errors`](packages/queue-errors)                               | glide-mq retry classification and rate-limit helpers                                 |
| [`@vouchington/worker-runtime`](packages/worker-runtime)                           | Queue selection, GlideMQ worker loading, and schedule registration                   |
| [`@vouchington/pagination`](packages/pagination)                                   | Cursor codecs, guards, and configuration-owned query parsing                         |
| [`@vouchington/csv`](packages/csv)                                                 | BOM-safe parsing and spreadsheet-safe CSV serialization                              |
| [`@vouchington/localization`](packages/localization)                               | Browser-safe catalog contracts, selectors, and locale fallback                       |
| [`@vouchington/localization-compiler`](packages/localization-compiler)             | JSON-to-SQLite compiler, CLI resolver, and native resource helpers                   |
| [`@vouchington/html-utils`](packages/html-utils)                                   | HTML entity decoding and text helpers                                                |
| [`@vouchington/html-sanitizer`](packages/html-sanitizer)                           | Policy-injected HTML fragment sanitizer                                              |
| [`@vouchington/phone-validation`](packages/phone-validation)                       | Phone normalization and predicates                                                   |
| [`@vouchington/edge`](packages/edge)                                               | Injected Cloudflare Worker header, CSP, auth, and cache builders                     |
| [`@vouchington/uuid-v7`](packages/uuid-v7)                                         | UUIDv7 generation, validation, and date bounds                                       |
| [`@vouchington/dynamic-config`](packages/dynamic-config)                           | Role authorizer and admin view primitives for valkyries                              |
| [`@vouchington/stripe`](packages/stripe)                                           | Stripe client factory, webhook verification, event narrowing, param builders         |
| [`@vouchington/dynamic-config`](packages/dynamic-config)                           | Registry, validators, and authorized admin service over valkyries                    |
| [`@vouchington/frontmatter`](packages/frontmatter)                                 | Deterministic YAML frontmatter serialization                                         |
| [`@vouchington/email`](packages/email)                                             | React Email render helpers, style factories, catalog copy, and locale resolution     |
| [`@vouchington/oauth-client`](packages/oauth-client)                               | AT Protocol OAuth client builder and EC keyset parser                                |
| [`@vouchington/http-transport`](packages/http-transport)                           | Redirect-safe transport with injected fetch/address pinning                          |
| [`@vouchington/image-resize`](packages/image-resize)                               | Sharp transforms, file output, metadata, and negotiation                             |
| [`@vouchington/media`](packages/media)                                             | Upload validation, streams, and split S3 primitives                                  |
| [`@vouchington/wikimedia`](packages/wikimedia)                                     | Injected Wikimedia search and page-summary client                                    |
| [`@vouchington/memberships`](packages/memberships)                                 | Membership catalog, SKU grouping, and status utilities                               |
| [`@vouchington/browser-crawl`](packages/browser-crawl)                             | Injected Playwright rendered-page collection                                         |
| [`@vouchington/domain-verification`](packages/domain-verification)                 | DNS TXT and well-known verification, and MX lookup                                   |
| [`@vouchington/crawler-html`](packages/crawler-html)                               | HTML content decoding and extraction                                                 |
| [`@vouchington/embeds`](packages/embeds)                                           | Policy-injected HTML unfurl and oEmbed resolution                                    |
| [`@vouchington/rss-parser`](packages/rss-parser)                                   | RSS, Atom, and JSON feed parsing                                                     |
| [`@vouchington/rss-crawler`](packages/rss-crawler)                                 | Transport-injected feed crawling                                                     |
| [`@vouchington/robots`](packages/robots)                                           | Transport- and cache-injected robots.txt evaluation                                  |
| [`@vouchington/explain-plan`](packages/explain-plan)                               | Dev-time EXPLAIN ANALYZE capture, plan statistics, warnings, and pressure gates      |
| [`@vouchington/typed-entities`](packages/typed-entities)                           | Transaction-scoped typed entity aliases, hierarchy, and hostnames                    |
| [`@vouchington/request-contract-validation`](packages/request-contract-validation) | Caller-injected Ajv request carrier validation                                       |
| [`@vouchington/rate-limit`](packages/rate-limit)                                   | Valkyries house layer: api-server middleware and edge bindings                       |
| [`@vouchington/oauth-server`](packages/oauth-server)                               | Injected-store OAuth 2.0 authorization-server primitives                             |
| [`@vouchington/api-client`](packages/api-client)                                   | Injected-config request wrappers, errors, admission idempotency, paginated-list hook |
| [`@vouchington/react-focus`](packages/react-focus)                                 | React hooks that keep the keyboard focus when a row or a dialog goes away            |
| [`@vouchington/react-unsaved-changes`](packages/react-unsaved-changes)             | React hooks that ask before unsaved form changes are lost                            |
| [`@vouchington/script-loader`](packages/script-loader)                             | Script loader, plus Turnstile, reCAPTCHA, Google, Apple and Facebook sign-in hooks   |
| [`@vouchington/mcp-server`](packages/mcp-server)                                   | MCP tool types, schema utilities, merged tools, bounded results, HTTP handler        |

## Commands

pnpm is not pinned: any pnpm 12 works locally. CI installs the newest pnpm 12 that is at least a
day old.

```sh
pnpm install
pnpm run lint
pnpm run typecheck
pnpm run build
pnpm test
pnpm run test:coverage
```

Postgres 18 is required for tests (`DATABASE_URL`, default
`postgres://postgres:postgres@127.0.0.1:5432/postgres`).

## Publishing

Normal releases use the `Release` workflow and npm trusted publishing (OIDC); there is no
`NPM_TOKEN`. A maintainer performs the one-time initial `0.0.0` bootstrap before configuring trust:
`npm publish ./packages/<directory> --access public`.

`Release first-party updates` starts that workflow by itself when `main` requires a version of
`@jongleberry/*`, `valkyries` or `ssrf-guard` that a package's last release does not allow. It
releases one package at a time, as a minor version, with everything unreleased on `main`.
