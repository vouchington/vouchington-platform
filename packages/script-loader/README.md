# @vouchington/script-loader

React 19 hooks that load a third-party script once per URL, run a Cloudflare Turnstile widget, and
sign in with Google or Apple. React is a required peer. Like
`@vouchington/api-client/paginated-list`, these modules do not emit a `'use client'` directive:
import them from a client component.

## `@vouchington/script-loader`

`useLoadScript(src, options)` returns `{ isLoaded, isError }`. An empty `src` loads nothing.
Options are `nonce`, `integrity`, `crossOrigin`, and `errorRetryMs` (default 30 seconds before a
failed URL may be requested again). Hooks share one `<script>` tag per `src`.

## `@vouchington/script-loader/turnstile`

`useTurnstile({ siteKey, onSuccess, onExpire, onError, enabled, scriptSrc })` returns
`{ ref, reset, isError }`. `enabled: false` loads nothing. `scriptSrc` defaults to
`TURNSTILE_SCRIPT_SRC`. The application supplies the site key and callbacks. This module declares
`window.turnstile`.

## `@vouchington/script-loader/google-sign-in`

`useGoogleSignIn({ clientId, scriptSrc })` returns `{ isAvailable, isLoaded, login }` for Google
Identity Services. `login({ nonce })` resolves with the ID token. `scriptSrc` defaults to
`GOOGLE_SIGN_IN_SCRIPT_SRC`. This module declares `window.google` and `window.onGoogleLibraryLoad`.

## `@vouchington/script-loader/apple-sign-in`

`useAppleSignIn({ clientId, callbackPath, scope, scriptSrc })` returns the same shape.
`login({ nonce })` opens Apple's popup and resolves with `{ token, nonce, userData }`. Apple receives
the SHA-256 hash of the nonce; compare the raw one's hash with the ID token's `nonce` claim on the
server. `callbackPath` is resolved against the current origin. This module declares `window.AppleID`.

For both, an empty `clientId` turns sign-in off and loads no script, and a login the person cancels
rejects with `OAuthCancelledError` from `@vouchington/utils/oauth-popup`. Any other failure is a
`SignInError`, exported by both modules, with a `code`:

- `not_loaded`: the provider's library is not ready.
- `login_in_progress`: Apple only. One login runs at a time on a page.
- `provider_error`: Apple refused the login, or either library threw while starting it. The `cause` is
  what the library returned or threw.

Google also rejects with `OAuthCancelledError` when its prompt is skipped or never appears, whatever
the cause. That includes a setup mistake such as an unregistered origin, so do not read a Google
cancellation as proof that the person declined.

A new Google login instead cancels one still pending anywhere on the page, because the browser may not
report a closed prompt; unmounting the component that started a login cancels it too. Pass Google a
`nonce`: without one, a late response to the replaced login can resolve the new one. The server must
verify the ID token and its nonce.

## `@vouchington/script-loader/testing`

`resetScriptLoaderForTests()` clears the shared script state between tests. It does not remove
`<script>` tags already in the document.
