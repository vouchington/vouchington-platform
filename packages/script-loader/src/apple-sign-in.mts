import { OAuthCancelledError } from '@vouchington/utils/oauth-popup'

import { useLoadScript } from './index.mts'
import { SignInError } from './sign-in-error.mts'

export { SignInError, type SignInErrorCode } from './sign-in-error.mts'

export const APPLE_SIGN_IN_SCRIPT_SRC =
  'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js'

export interface AppleSignInConfiguration {
  clientId: string
  scope: string
  redirectURI: string
  usePopup: boolean
  nonce?: string
}

export interface AppleSignInResponse {
  authorization: { id_token: string; code: string; state?: string }
  /** Apple sends the user only on their first sign-in. */
  user?: { name?: { firstName?: string; lastName?: string }; email?: string }
}

export interface AppleIdAuthApi {
  init: (config: AppleSignInConfiguration) => void
  signIn: () => Promise<AppleSignInResponse>
}

declare global {
  interface Window {
    AppleID?: { auth?: AppleIdAuthApi }
  }
}

export interface UseAppleSignInOptions {
  /** An empty client ID turns sign-in off and loads no script. */
  clientId: string
  /** Same-origin path registered with Apple as the redirect URI. */
  callbackPath: string
  /** Defaults to `name email`. */
  scope?: string
  /** Defaults to APPLE_SIGN_IN_SCRIPT_SRC. */
  scriptSrc?: string
}

export interface AppleSignInResult {
  token: string
  /** The raw nonce. Apple receives its SHA-256 hash, which the ID token carries back. */
  nonce: string
  userData?: { name: string }
}

export interface UseAppleSignInReturn {
  isAvailable: boolean
  isLoaded: boolean
  login: (options?: { nonce: string }) => Promise<AppleSignInResult>
}

const CANCELLATION_CODES: ReadonlySet<unknown> = new Set([
  'popup_closed_by_user',
  'user_cancelled_authorize',
])

// Every hook instance shares the page's one `window.AppleID`, so it allows one login at a time.
let loginInProgress = false

export function useAppleSignIn({
  clientId,
  callbackPath,
  scope = 'name email',
  scriptSrc = APPLE_SIGN_IN_SCRIPT_SRC,
}: UseAppleSignInOptions): UseAppleSignInReturn {
  const isAvailable = Boolean(clientId)
  const { isLoaded, isError } = useLoadScript(isAvailable ? scriptSrc : '')

  async function login(options?: { nonce: string }): Promise<AppleSignInResult> {
    const api = window.AppleID?.auth
    if (!api) throw new SignInError('not_loaded', 'Apple Sign In not loaded')
    if (loginInProgress) {
      throw new SignInError('login_in_progress', 'Apple login already in progress')
    }
    loginInProgress = true
    try {
      const nonce = options?.nonce ?? toHex(crypto.getRandomValues(new Uint8Array(32)))
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))
      const response = await signIn(api, {
        clientId,
        scope,
        redirectURI: `${window.location.origin}${callbackPath}`,
        usePopup: true,
        nonce: toHex(new Uint8Array(digest)),
      })
      const { firstName, lastName } = response.user?.name ?? {}
      const name = [firstName, lastName].filter(Boolean).join(' ')
      return { token: response.authorization.id_token, nonce, ...(name && { userData: { name } }) }
    } finally {
      loginInProgress = false
    }
  }

  return { isAvailable, isLoaded: isLoaded && !isError, login }
}

async function signIn(
  api: AppleIdAuthApi,
  config: AppleSignInConfiguration,
): Promise<AppleSignInResponse> {
  try {
    api.init(config)
    return await api.signIn()
  } catch (error) {
    throw toSignInError(error)
  }
}

/** Apple rejects with `{ error: code }`, not with an `Error`. */
function toSignInError(cause: unknown): Error {
  const code = (cause as { error?: unknown } | null | undefined)?.error
  if (CANCELLATION_CODES.has(code)) return new OAuthCancelledError('Apple')
  return new SignInError('provider_error', 'Apple login failed', { cause })
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
