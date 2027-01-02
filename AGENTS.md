# Development

pnpm workspace. Node >= 24. Published packages live under `packages/`.

## Scope

This repository holds reusable modules: libraries with a stable API that several `vouchington*`
repositories import, including testing and dev subpaths such as `@vouchington/postgres/testing`.
One-off CI scripts, CLI glue, and repository policy checks belong in `vouchington-tooling`. Code
that is useful outside Vouchington and carries none of its conventions belongs upstream in
`jongleberry/*` or `jonathanong/*`. The extraction rules under Packages decide what qualifies.

## Commands

```bash
pnpm install
pnpm run lint
pnpm run typecheck
pnpm run build
pnpm test
pnpm run test:coverage
pnpm run test:unit
pnpm run test:postgres
pnpm run test:valkey
pnpm run test:browser
pnpm run test:bun-bundles
```

`test:bun-bundles` needs Bun and a prior `pnpm run build`. It bundles every export entry, except
test-only ones, with Bun and fails when a bundle's exports differ from Node's, including when the bundler could not follow
a dependency. Entries that cannot run under Bun for other reasons are listed, with a reason, in
`KNOWN_BUN_INCOMPATIBLE` in `scripts/bun-bundle-smoke.mts`.

Do not publish typed source under a Bun `aot` export condition. It was tried on 40 packages with Bun
1.5.0 (#785), and a compiled API showed no measurable gain in CPU, throughput, memory, or startup.
Applications compile these packages ahead of time from their normal build. Try it again only when a
newer Bun makes better use of library types, or a profile shows a hot path in one of these packages.

`oxlint` is type-aware and denies warnings. Source files are capped at 200 lines; tests at 500.

Tests are split by the service they need, selected by filename (vitest `projects` in `vitest.config.mts`):

- `*.postgres.test.mts` needs Postgres 18 (`DATABASE_URL`). Name any test that connects to a database this way.
- `*.valkey.test.mts` needs Valkey (`VALKEY_URL=host:port`) and skips when it is unset.
- `*.build.test.mts` needs no service but reads `packages/*/dist`. Name any test that needs built files
  this way, and never build inside a test: `test/build-packages.mts` deletes and rebuilds every `dist`
  once per run, and only when such a file is selected.
- `*.browser.test.mts` needs Playwright's Chromium; get it once with `pnpm run test:browser:install`. Use it
  only for behavior jsdom does not have, such as real history traversals.
- every other `*.test.mts` needs no service. `test:unit` runs these and the `build` tests.

`pnpm test` runs everything, so it needs Postgres and Chromium locally. `pnpm run test:coverage` leaves out
the browser tests, whose code runs outside Node and adds no coverage; CI runs them in the `unit` job. CI runs `unit`,
`postgres` and `valkey` jobs, each with only its own service. The `test` job merges their vitest blobs
(`test:partial`, `test:merge-coverage`) and enforces 100% coverage over the union; it is the required check.
The `valkey` job passes while no `*.valkey.test.mts` file exists. Locally:

```bash
docker run --rm -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:18
docker run --rm -p 6379:6379 valkey/valkey:9.2.0
VALKEY_URL=localhost:6379 pnpm run test:valkey
```

Test files that run migrations must use `useIsolatedDatabase()` from `packages/postgres/src/test-helpers.mts`:
the migration advisory lock is per database, and `VITEST_MAX_WORKERS` overrides `fileParallelism: false`.

## Packages

- `@vouchington/auth` — injected WebAuthn passkey ceremony primitives
- `@vouchington/postgres` — PostgreSQL runtime factory
- `@vouchington/postgres-testing` — subpath-only, dev-time Vitest helpers for `@vouchington/postgres`: `/faults` (query and transaction spies) and `/shared-db-scope-guard`
- `@vouchington/playwright` — dev-time Playwright helpers: browser issue and UI error monitoring, blocked third-party network, page helpers and checks, and `/config` (config builder and timeout guard)
- `@vouchington/vitest` — subpath-only, dev-time Vitest helpers: `/diagnostics` (fork, leak, network, and reporter helpers), `/diagnostics/browser` (browser-safe entry), `/effective-timeout`, and `/fixture-deadline`
- `@vouchington/postgres/views` — managed view runner for SQL files and named generated SQL sources; behavior in `packages/postgres/README.md`
- `@vouchington/utils` — dependency-free, runtime-portable explicit-subpath utilities; no source file imports a Node built-in
- `@vouchington/server-utils` — dependency-free server-only explicit-subpath utilities for Node and Bun: `api-errors`, `child-process`, `error-tree`, `graceful-shutdown`, `http-signatures`, `jsonl-partition-writer` (buffered per-partition JSON Lines file appender with injected paths and error sink), `provider-replay` (recorded HTTP responses for Fetch and AWS SDK tests), `token-secrets`, `url-signing`, and `web-push-vapid`
- `@vouchington/utils/fetch-ports` — Fetch-forbidden port checks and Fetch-safe loopback listeners
- `@vouchington/utils/sentry-envelope` and `/scopes` — injected envelope limits and scope catalogs
- `@vouchington/utils/terminal-job-removal` — injected-client WATCH and atomic removal of terminal jobs
- `@vouchington/utils/script-registry` — exit-time release of injected native script handles
- `@vouchington/utils/worker-concurrency` — env-driven worker concurrency resolution with injected variable names
- `@vouchington/utils/money-format` — exact currency formatting and localized money-input parsing over an injected money catalog
- `@vouchington/utils/service-worker-activation` — optional-timeout wait until a service worker registration is active
- `@vouchington/utils/turnstile-siteverify`, `/recaptcha-enterprise`, and `/web-risk` — injected-fetch provider clients that classify success, user-level rejection, and retryable or terminal provider errors
- `@vouchington/session-jwt` — portable RS512 JWT primitives
- `@vouchington/pagination` — cursor codecs, guards, and configurable query parsing
- `@vouchington/queue-errors` — GlideMQ retry classification and rate-limit helpers
- `@vouchington/worker-runtime` — queue selection, GlideMQ worker/schedule loading, lifecycle/serve/queue-class helpers, `/glide-mq` runtime factory, `/sqs` polling consumer, `/schedule-manifest` scheduler manifests, command client and stats, and `/testing` Vitest harness
- `@vouchington/crawler-html` — HTML content decoding and extraction
- `@vouchington/embeds` — policy-injected HTML unfurl and oEmbed resolution
- `@vouchington/rss-parser` — RSS, Atom, and JSON feed parsing
- `@vouchington/rss-crawler` — transport-injected feed crawling
- `@vouchington/robots` — transport- and cache-injected robots.txt evaluation
- `@vouchington/browser-crawl` — injected Playwright rendered-page collection
- `@vouchington/domain-verification` — DNS TXT and secure-transport verification primitives, and MX lookup
- `@vouchington/http-transport` — redirect-safe transport with injected fetch/address pinning, plus `/fetch` (timed fetch, HTTP error mapping) and `/dispatchers` (injectable undici dispatcher factory)
- `@vouchington/image-resize` — Sharp transforms, file output, metadata, and negotiation
- `@vouchington/media` — media validation, stream lifecycle, and injected S3 primitives
- `@vouchington/wikimedia` — injected Wikimedia search and page-summary client
- `@vouchington/memberships` — membership catalog, SKU grouping, and status utilities
- `@vouchington/typed-entities` — injected transaction-scoped typed entity semantics
- `@vouchington/request-contract-validation` — bundle-injected Ajv request carrier validation
- `@vouchington/rate-limit` — house layer over valkyries: api-server middleware, overlapped limits, and `/edge` Cloudflare bindings
- `@vouchington/api-client` — injected-config browser/server request wrappers, errors, admission idempotency, and a paginated-list hook

- `@vouchington/csv` — BOM-safe CSV parsing and spreadsheet-safe serialization
- `@vouchington/localization` — browser-safe catalog contracts, selectors, and fallback
- `@vouchington/localization-compiler` — SQLite compiler, CLI resolver, and native resource helpers
- `@vouchington/html-utils` — HTML entity and text helpers
- `@vouchington/html-sanitizer` — policy-injected HTML fragment sanitizer
- `@vouchington/phone-validation` — E.164 normalization and predicates
- `@vouchington/uuid-v7` — UUIDv7 creation, validation, date bounds, and base36 suffixes
- `@vouchington/dynamic-config` — role authorizer and snake_case admin view primitives for valkyries dynamic-config
- `@vouchington/stripe` — Stripe client factory, webhook verification, event narrowing, and param builders/parsers
- `@vouchington/dynamic-config` — registry, descriptor, validator, and injected-authorization admin layer over valkyries dynamic-config
- `@vouchington/edge` — Cloudflare Worker builders with injected routes, origins, and CSP sources
- `@vouchington/oauth-server` — OAuth 2.0 authorization-server primitives with injected stores
- `@vouchington/frontmatter` — Deterministic YAML frontmatter serialization
- `@vouchington/email` — React Email render helpers, style factories, injected catalog copy, and locale resolution
- `@vouchington/sentry` — Sentry SDK init options, least-data policy, event filtering, coded errors, and Node/browser capture helpers
- `@vouchington/ai` — subpath-only model-call primitives: `/providers` (usage, pricing, JSON-output adapters) and `/structured-decisions` (codecs, classification)
- `@vouchington/aws` — SES, SQS, Firehose, and CloudWatch command builders, batching, codecs, and throttling classifiers, an injected-client Athena query runner (`/athena`), plus `/testing`: AWS Emulator lifecycle and S3, SQS, and Firehose seeding helpers
- `@vouchington/oauth-client` — subpath-only `/atproto`: injected-store AT Protocol OAuth client builder and EC keyset parser
- `@vouchington/react-focus` — React hooks that keep the keyboard focus when a list row, a button, or a dialog goes away, driven by `data-focus-*` attributes
- `@vouchington/react-unsaved-changes` — React hooks that ask before a link, Back or Forward, a shortcut, or a dismissed dialog loses unsaved form changes, with an injected router
- `@vouchington/script-loader` — shared script loader, Cloudflare Turnstile and reCAPTCHA Enterprise hooks, and Google, Apple, and Facebook sign-in hooks
- `@vouchington/explain-plan` — dev-time, injected-client EXPLAIN ANALYZE capture, plan-only probes, versioned capture files, plan statistics, warnings, and pressure gates
- `@vouchington/mcp-server` — subpath-only MCP building blocks: `/types`, `/schema`, `/tools` (merged and manage-entity tools), `/results`, `/untrusted`, and a stateless `/http` handler

Do not extract shadcn/ui components: applications generate and own them with the shadcn CLI. Custom, product-agnostic React components, hooks, and helpers that are not shadcn output may be extracted under the normal rules.

Extracted APIs must be opinionated generic utilities, never business-logic orchestration. Generic
orchestration utilities are fine when they know nothing about the domain and callers inject the
work: retry loops, per-item transaction runners, middleware installers, idempotency managers, and
dependency-ordered appliers. An extraction must earn its place: it must reduce lines of code in its
dependents without adding indirection to their business logic. Business workflows, domain state transitions, product identifiers,
product defaults, policy, persistence, and authorization belong in application adapters. Packages may encode safe, reusable implementation defaults when callers
can override product-facing choices. Dependency-free code belongs in an explicit
`@vouchington/utils/<subpath>` export only when it imports no Node built-ins (no `node:*` or bare
built-in specifier, enforced by `test/utils-portability.test.mts` and dependency-cruiser).
Dependency-free server-only code, which imports Node built-ins, belongs in an explicit
`@vouchington/server-utils/<subpath>` export and must run on both Node and Bun (`pnpm run
test:bun-bundles` covers every entry). Code requiring any third-party runtime dependency must be its
own `@vouchington/<name>` package and declare that dependency there. Node built-ins do not count as
third-party dependencies.
Exception: reusable, standalone development tooling that consumers install as a devDependency, such
as `@vouchington/explain-plan`, may be its own package even with no third-party runtime dependencies.

Test code that needs a test runner or another test-only dependency belongs in its own
`@vouchington/<name>-testing` package, never in a subpath of a runtime package, so production installs
do not resolve it.

Record the source SHA and path list in the commit body when copying from the product monorepo.

`@vouchington/server-utils/http-signatures` is a Node-and-Bun Cavage-12 engine. Callers inject signed
headers, algorithms, and maxAge on both sign and verify. Applications own keyId URIs, PEM
decrypt, persistence, and delivery.

`@vouchington/typed-entities` is the exception to the normal explicit-subpath utility convention:
its cohesive public API is root-export-only. Applications own entity type strings, schema, policy,
authorization, and transaction implementation; the package owns only generic semantic invariants.

The `codex-review` commit status (`.github/workflows/codex-review.yml`) is pending on each non-Dependabot
PR head SHA until `chatgpt-codex-connector[bot]` reviews that exact SHA, posts a no-findings summary for
it, or reports a usage limit (then it passes as "Codex unavailable"). Dependabot PRs pass immediately.
It is event-driven; never poll for it.

## Publishing

Normal releases are workflow-only: `Release` publishes with npm trusted publishing (OIDC).
For a new package only, a maintainer may bootstrap `0.0.0` before trust configuration with
`npm publish ./packages/<directory> --access public`; all later releases remain OIDC-only.
`RELEASE_TOKEN` needs Contents Read & Write for the version-bump push and GitHub release.

## Agent Blackboard

Journal sessions through the `agent-blackboard` plugin and the `agent-journaling` skills from the
`ratchet-stack` marketplace, which the host enables. This repository registers no blackboard MCP
server, plugin, marketplace, or tool grant of its own. Pass your session id explicitly: the one your
harness gives you (such as `CLAUDE_CODE_SESSION_ID` or `CODEX_THREAD_ID`, read in a shell) or, when
it gives none, one `<agent>-<uuid>` that you generate once and reuse for the whole session. A
missing id is never a reason to skip an entry. A subagent never uses its parent's id, which its
shell can show: it uses the one it was assigned or generates its own, and passes its direct parent's
as `parentSessionId`. Use only the client credential supplied by `AGENT_BLACKBOARD_TOKEN` with
`AGENT_BLACKBOARD_URL`; fail closed when either credential is missing, malformed, or unavailable,
and never substitute an admin credential.
