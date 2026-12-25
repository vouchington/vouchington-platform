import { useEffect } from 'react'

import { useLoadScript } from './index.mts'
import { SignInError } from './sign-in-error.mts'

export { SignInError, type SignInErrorCode } from './sign-in-error.mts'

export const FACEBOOK_SIGN_IN_SCRIPT_SRC = 'https://connect.facebook.net/en_US/sdk.js'

export interface FacebookConfiguration {
  appId: string
  version: string
  cookie: boolean
  xfbml: boolean
}

export interface FacebookLoginResponse {
  status?: string
  authResponse?: { accessToken: string } | null
}

export interface FacebookApi {
  init: (config: FacebookConfiguration) => void
  login: (callback: (response: FacebookLoginResponse) => void, options: { scope: string }) => void
}

declare global {
  interface Window {
    FB?: FacebookApi
  }
}

export interface UseFacebookSignInOptions {
  /** An empty app ID turns sign-in off and loads no script. */
  appId: string
  /** Graph API version, such as `v25.0`. */
  version: string
  /** Comma-separated permissions. Defaults to `email`. */
  scope?: string
  /** Defaults to FACEBOOK_SIGN_IN_SCRIPT_SRC. */
  scriptSrc?: string
}

export interface UseFacebookSignInReturn {
  isAvailable: boolean
  isLoaded: boolean
  /** Resolves with the access token. Call it from a click, or the browser may block the popup. */
  login: () => Promise<string>
}

// The SDK keeps one configuration per page and warns when it is initialized again.
let initialized: { api: FacebookApi; appId: string; version: string } | null = null

function initialize(api: FacebookApi, appId: string, version: string): void {
  if (initialized?.api === api && initialized.appId === appId && initialized.version === version) {
    return
  }
  api.init({ appId, version, cookie: false, xfbml: false })
  initialized = { api, appId, version }
}

export function useFacebookSignIn({
  appId,
  version,
  scope = 'email',
  scriptSrc = FACEBOOK_SIGN_IN_SCRIPT_SRC,
}: UseFacebookSignInOptions): UseFacebookSignInReturn {
  const isAvailable = Boolean(appId)
  const script = useLoadScript(isAvailable ? scriptSrc : '')
  const isLoaded = script.isLoaded && Boolean(window.FB)

  useEffect(() => {
    if (!isLoaded || !window.FB) return
    try {
      initialize(window.FB, appId, version)
    } catch {
      // login() initializes again, and reports the failure to its caller.
    }
  }, [appId, isLoaded, version])

  function login(): Promise<string> {
    return new Promise((resolve, reject) => {
      const api = window.FB
      if (!isAvailable || !api) {
        reject(new SignInError('not_loaded', 'Facebook SDK not loaded'))
        return
      }
      try {
        initialize(api, appId, version)
        api.login(
          ({ status, authResponse }) => {
            if (status === 'connected' && authResponse) resolve(authResponse.accessToken)
            else if (status === 'not_authorized') {
              reject(
                new SignInError('permission_denied', 'Facebook permissions not granted', {
                  cause: { status },
                }),
              )
            } else {
              reject(
                new SignInError('not_completed', 'Facebook login not completed', {
                  cause: { status },
                }),
              )
            }
          },
          { scope },
        )
      } catch (cause) {
        reject(new SignInError('provider_error', 'Facebook login failed', { cause }))
      }
    })
  }

  return { isAvailable, isLoaded, login }
}
