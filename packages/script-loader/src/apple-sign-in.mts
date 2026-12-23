import { OAuthCancelledError } from '@vouchington/utils/oauth-popup'
import { useRef } from 'react'

import { useLoadScript } from './index.mts'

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

export function useAppleSignIn({
  clientId,
  callbackPath,
  scope = 'name email',
  scriptSrc = APPLE_SIGN_IN_SCRIPT_SRC,
}: UseAppleSignInOptions): UseAppleSignInReturn {
  const isAvailable = Boolean(clientId)
  const { isLoaded, isError } = useLoadScript(isAvailable ? scriptSrc : '')
  const inProgressRef = useRef(false)

  async function login(options?: { nonce: string }): Promise<AppleSignInResult> {
    const api = window.AppleID?.auth
    if (!api) throw new Error('Apple Sign In not loaded')
    if (inProgressRef.current) throw new Error('login already in progress')
    inProgressRef.current = true
    try {
      const nonce = options?.nonce ?? toHex(crypto.getRandomValues(new Uint8Array(32)))
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))
      api.init({
        clientId,
        scope,
        redirectURI: `${window.location.origin}${callbackPath}`,
        usePopup: true,
        nonce: toHex(new Uint8Array(digest)),
      })
      const response = await api.signIn().catch(() => {
        throw new OAuthCancelledError('Apple')
      })
      const { firstName, lastName } = response.user?.name ?? {}
      const name = [firstName, lastName].filter(Boolean).join(' ')
      return { token: response.authorization.id_token, nonce, ...(name && { userData: { name } }) }
    } finally {
      inProgressRef.current = false
    }
  }

  return { isAvailable, isLoaded: isLoaded && !isError, login }
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
