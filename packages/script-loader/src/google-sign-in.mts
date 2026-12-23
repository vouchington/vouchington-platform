import { OAuthCancelledError } from '@vouchington/utils/oauth-popup'
import { decodeBase64Url } from '@vouchington/utils/web-push'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

import { useLoadScript } from './index.mts'
import { SignInError } from './sign-in-error.mts'

export { SignInError, type SignInErrorCode } from './sign-in-error.mts'

export const GOOGLE_SIGN_IN_SCRIPT_SRC = 'https://accounts.google.com/gsi/client'

export interface GoogleIdConfiguration {
  client_id: string
  nonce?: string
  auto_select?: boolean
  callback: (response: { credential?: string }) => void
}

export interface GooglePromptNotification {
  isNotDisplayed: () => boolean
  isSkippedMoment: () => boolean
}

export interface GoogleIdApi {
  initialize: (config: GoogleIdConfiguration) => void
  prompt: (callback: (notification: GooglePromptNotification) => void) => void
  cancel: () => void
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdApi } }
    onGoogleLibraryLoad?: () => void
  }
}

export interface UseGoogleSignInOptions {
  /** An empty client ID turns sign-in off and loads no script. */
  clientId: string
  /** Defaults to GOOGLE_SIGN_IN_SCRIPT_SRC. */
  scriptSrc?: string
}

export interface UseGoogleSignInReturn {
  isAvailable: boolean
  isLoaded: boolean
  /**
   * Resolves with the ID token. A nonce also turns off automatic account selection. A new login
   * cancels one still pending anywhere on the page, and so does unmounting the component that
   * started it. The browser may not report a closed prompt, so a login can stay pending until then.
   * Pass a nonce: without one, a late response to a replaced login can resolve the new one.
   */
  login: (options?: { nonce: string }) => Promise<string>
}

interface PendingLogin {
  api: GoogleIdApi
  resolve: (credential: string) => void
  reject: (error: Error) => void
}

// Google keeps only the last configuration on a page, so every hook instance shares one login.
let pendingLogin: PendingLogin | null = null

function cancelPendingLogin(): void {
  const login = pendingLogin
  if (!login) return
  pendingLogin = null
  login.api.cancel()
  login.reject(new OAuthCancelledError('Google'))
}

export function useGoogleSignIn({
  clientId,
  scriptSrc = GOOGLE_SIGN_IN_SCRIPT_SRC,
}: UseGoogleSignInOptions): UseGoogleSignInReturn {
  const isAvailable = Boolean(clientId)
  const hasLibrary = useGoogleLibrary(isAvailable)
  const { isLoaded } = useLoadScript(isAvailable ? scriptSrc : '')
  const ownLoginRef = useRef<PendingLogin | null>(null)

  useEffect(
    () => () => {
      if (pendingLogin === ownLoginRef.current) cancelPendingLogin()
    },
    [],
  )

  function login(options?: { nonce: string }): Promise<string> {
    const nonce = options?.nonce
    return new Promise((resolve, reject) => {
      const api = window.google?.accounts?.id
      if (!api) {
        reject(new SignInError('not_loaded', 'Google Identity Services not loaded'))
        return
      }
      cancelPendingLogin()
      const pending: PendingLogin = { api, resolve, reject }
      pendingLogin = pending
      ownLoginRef.current = pending
      const settle = (run: (login: PendingLogin) => void) => {
        if (pendingLogin !== pending) return
        pendingLogin = null
        run(pending)
      }
      try {
        api.initialize({
          client_id: clientId,
          ...(nonce !== undefined && { nonce, auto_select: false }),
          callback: ({ credential }) => {
            // Google can deliver an earlier login's response to the latest callback.
            if (credential && nonce !== undefined && hasOtherNonce(credential, nonce)) return
            settle((login) =>
              credential
                ? login.resolve(credential)
                : login.reject(new OAuthCancelledError('Google')),
            )
          },
        })
        api.prompt((notification) => {
          if (!notification.isNotDisplayed() && !notification.isSkippedMoment()) return
          settle((login) =>
            login.reject(
              new OAuthCancelledError('Google', 'Google login not displayed or skipped'),
            ),
          )
        })
      } catch (cause) {
        settle((login) =>
          login.reject(new SignInError('provider_error', 'Google login failed', { cause })),
        )
      }
    })
  }

  return { isAvailable, isLoaded: isLoaded && hasLibrary, login }
}

/** Only compares nonces. The server verifies the token, so an unreadable one is left for it to refuse. */
function hasOtherNonce(idToken: string, nonce: string): boolean {
  try {
    const payload = decodeBase64Url(idToken.split('.')[1] ?? '')
    const claims = JSON.parse(new TextDecoder().decode(payload)) as { nonce?: unknown }
    return claims.nonce !== nonce
  } catch {
    return false
  }
}

// The script's load event can fire before the library is ready; Google calls this global when it is.
const libraryListeners = new Set<() => void>()
let installedCallback: (() => void) | undefined

function useGoogleLibrary(enabled: boolean): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return () => undefined
      installLibraryCallback()
      libraryListeners.add(listener)
      return () => {
        libraryListeners.delete(listener)
      }
    },
    [enabled],
  )
  return useSyncExternalStore(
    subscribe,
    () => enabled && Boolean(window.google?.accounts?.id),
    () => false,
  )
}

function installLibraryCallback(): void {
  if (installedCallback) return
  const previous = window.onGoogleLibraryLoad
  installedCallback = () => {
    previous?.()
    for (const listener of libraryListeners) listener()
  }
  window.onGoogleLibraryLoad = installedCallback
}
