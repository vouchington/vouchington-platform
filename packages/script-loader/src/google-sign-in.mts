import { OAuthCancelledError } from '@vouchington/utils/oauth-popup'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

import { useLoadScript } from './index.mts'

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
   * Resolves with the ID token. A nonce also turns off automatic account selection. One login runs at
   * a time on a page; unmounting the component that started it cancels it.
   */
  login: (options?: { nonce: string }) => Promise<string>
}

interface PendingLogin {
  resolve: (credential: string) => void
  reject: (error: Error) => void
}

// Google keeps only the last configuration on a page, so every hook instance shares one login.
let pendingLogin: PendingLogin | null = null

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
      const own = ownLoginRef.current
      if (!own || pendingLogin !== own) return
      pendingLogin = null
      own.reject(new OAuthCancelledError('Google'))
    },
    [],
  )

  function login(options?: { nonce: string }): Promise<string> {
    return new Promise((resolve, reject) => {
      const api = window.google?.accounts?.id
      if (!api) {
        reject(new Error('Google Identity Services not loaded'))
        return
      }
      if (pendingLogin) {
        reject(new Error('login already in progress'))
        return
      }
      const pending: PendingLogin = { resolve, reject }
      pendingLogin = pending
      ownLoginRef.current = pending
      const settle = (run: (login: PendingLogin) => void) => {
        if (pendingLogin !== pending) return
        pendingLogin = null
        run(pending)
      }
      api.initialize({
        client_id: clientId,
        ...(options && { nonce: options.nonce, auto_select: false }),
        callback: ({ credential }) =>
          settle((login) =>
            credential
              ? login.resolve(credential)
              : login.reject(new OAuthCancelledError('Google')),
          ),
      })
      api.prompt((notification) => {
        if (!notification.isNotDisplayed() && !notification.isSkippedMoment()) return
        settle((login) =>
          login.reject(new OAuthCancelledError('Google', 'Google login not displayed or skipped')),
        )
      })
    })
  }

  return { isAvailable, isLoaded: isLoaded && hasLibrary, login }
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
