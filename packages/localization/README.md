# @vouchington/localization

Browser-safe localization contracts for Node 24+ and browsers. The package owns locale
normalization (`en` aliases `en-US`), exact and terminal-prefix selector validation, ordered
fallback, and deterministic catalog-table serialization. It does not load catalogs, open SQLite,
or interpolate message text.

Catalog source separates reusable copy from where each consumer renders it:

- `copies.json`: `{ id, descriptor }` rows.
- `aliases.json`: `{ consumer, alias, copyId }` rows.
- `translations/<locale>.json`: `{ id, value }` rows.
- `routes.json` (generated): legacy `{ consumer, selectorId, alias }` rows remain accepted during
  migration. New rows use `{ consumer, pattern, alias? }`; a row without `alias` records a known
  empty selector. Runtime IDs depend only on the pattern, never on its aliases, so a client
  and a catalog built from different commits still agree on them.

A route selector resolves its generated membership independently of alias spelling, then returns
the existing v1 alias-keyed wire response. Multiple aliases and consumers can therefore share one
copy and its full translation variants.

`@vouchington/localization-compiler` expands generated pattern rows into an immutable SQLite
artifact, persists known selector IDs separately from aliases, and resolves the same selectors
locally. Its CLI owns table updates, formatting, CSV interchange, and three-way merges so catalog
edits remain deterministic.

The root also exports `createUnresolvedMessageReporter(locale, capture)`, a server-safe
`onUnresolved` callback that reports each missing key once per locale through the injected
`capture` and renders an empty string, plus `seedFromBootstrap(bootstrap, deserialize, seed)`.
Server rendering imports them from the root; the `'use client'` React subpath re-exports them.

## `@vouchington/localization/react`

Thin React 19 primitives (`react` is an optional peer of this subpath only; the root entry never
imports it):

- `createLocaleBindings(defaultLocale)`: `LocaleContext`, `LocaleProvider`, `useLocale`.
- `createMessagesCache(loadMessages)`: per-locale catalog cache with `seedMessages`,
  `mergeMessages`, `invalidateMessages`; seeded entries are pre-fulfilled so `use()` never
  suspends during hydration.
- `createTranslationsHook({ cache, useLocale, normalizeLocale, defaultLocale, createTranslator })`:
  suspends on the active locale's catalog and returns a memoized translator.
- `CatalogHydrator`: merges a server-fetched catalog into the cache during render.
- Re-exports of the root's `createUnresolvedMessageReporter` and `seedFromBootstrap`.

Applications own the catalog loader, translator, supported locales, error capture, and the
generated route selectors; none are shipped here.
