# @vouchington/script-loader

React 19 hooks that load a third-party script once per URL, run a Cloudflare Turnstile widget, get
reCAPTCHA Enterprise tokens, and sign in with Google, Apple, or Facebook. React is a required peer. Like
`@vouchington/api-client/paginated-list`, these modules do not emit a `'use client'` directive:
import them from a client component.

## `@vouchington/script-loader`

`useLoadScript(src, options)` returns `{ isLoaded, isError }`. An empty `src` loads nothing.
Options are `nonce`, `integrity`, `crossOrigin`, and `errorRetryMs` (default 30 seconds before a
failed URL may be requested again). Hooks share one `<script>` tag per `src`.

## `@vouchington/script-loader/turnstile`

`useTurnstile({ siteKey, onSuccess, onExpire, onError, action, appearance, enabled, scriptSrc })`
returns `{ ref, reset, isError }`. `isError` covers a script that did not load and a widget that
failed; `reset`, a new token, or a new widget clears a widget error. `reset` cannot help when the
widget could not be created, so mount the component again. `action` names the operation, and
Cloudflare returns it when the server verifies the token. `enabled: false` loads nothing. `scriptSrc`
defaults to `TURNSTILE_SCRIPT_SRC`. The application supplies the site key and callbacks. This module declares
`window.turnstile`.

## `@vouchington/script-loader/recaptcha`

`useRecaptchaEnterprise({ siteKey, scriptSrc, timeoutMs })` returns `{ execute }`. `execute(action)`
resolves with a new token, or with `null` when the site key is empty, the library is not loaded, it
fails, or it takes longer than `timeoutMs` (default 10 seconds). It never rejects, so the server must
decide what a missing token means. An empty `siteKey` loads nothing. This module declares
`window.grecaptcha`.

## `@vouchington/script-loader/google-sign-in`

`useGoogleSignIn({ clientId, scriptSrc })` returns `{ isAvailable, isLoaded, login }` for Google
Identity Services. `login({ nonce })` resolves with the ID token. `scriptSrc` defaults to
`GOOGLE_SIGN_IN_SCRIPT_SRC`. This module declares `window.google` and `window.onGoogleLibraryLoad`.

## `@vouchington/script-loader/apple-sign-in`

`useAppleSignIn({ clientId, callbackPath, scope, scriptSrc })` returns the same shape.
`login({ nonce })` opens Apple's popup and resolves with `{ token, nonce, userData }`. Apple receives
the SHA-256 hash of the nonce; compare the raw one's hash with the ID token's `nonce` claim on the
server. `callbackPath` is resolved against the current origin. This module declares `window.AppleID`.

For Google and Apple, an empty `clientId` turns sign-in off and loads no script, and a login the
person cancels rejects with `OAuthCancelledError` from `@vouchington/utils/oauth-popup`. Any other failure is a
`SignInError`, exported by each sign-in module, with a `code`:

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

## `@vouchington/script-loader/facebook-sign-in`

`useFacebookSignIn({ appId, version, scope, scriptSrc })` returns `{ isAvailable, isLoaded, login }`.
`login()` resolves with the access token, which the server must verify. `version` is the Graph API
version, and `scope` defaults to `email`. An empty `appId` turns sign-in off and loads no script. The
SDK keeps one configuration per page, so use one `appId` and `version` on a page. This module declares
`window.FB`.

Every failure is a `SignInError`. Besides `not_loaded` and `provider_error`, its `code` can be:

- `permission_denied`: the person did not grant the permissions.
- `not_completed`: the login ended without a token. Facebook does not say why, so this includes a popup
  that the person closed.

For these two, the `cause` is `{ status }`, with the login status that Facebook reported.

## `@vouchington/script-loader/testing`

`resetScriptLoaderForTests()` clears the shared script state between tests. It does not remove
`<script>` tags already in the document.
