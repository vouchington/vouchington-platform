import { useCallback, useEffect, useRef, useState } from 'react'
import { useLoadScript } from './index.mts'

export const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

/** `interaction-only` shows the widget only when the visitor must act. */
export type TurnstileAppearance = 'always' | 'execute' | 'interaction-only'

export interface TurnstileRenderParameters {
  sitekey: string
  action?: string
  appearance?: TurnstileAppearance
  callback?: (token: string) => void
  'expired-callback'?: () => void
  'error-callback'?: () => void
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderParameters) => string | undefined
  reset: (widgetId: string) => void
  remove: (widgetId: string) => void
  getResponse: (widgetId: string) => string | undefined
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

export interface UseTurnstileOptions {
  siteKey: string
  onSuccess: (token: string) => void
  onExpire?: () => void
  onError?: () => void
  /** Names the operation the token is for. Cloudflare returns it when the server verifies the token. */
  action?: string
  /** Cloudflare's default is `always`. */
  appearance?: TurnstileAppearance
  /** When false, no script is loaded. */
  enabled?: boolean
  /** Defaults to TURNSTILE_SCRIPT_SRC. */
  scriptSrc?: string
}

export interface UseTurnstileReturn {
  ref: (node: HTMLDivElement | null) => void
  /**
   * Asks for a new token, and clears a widget error. Does nothing when the widget could not be
   * created: `isError` then stays true until the component mounts again or an option changes.
   */
  reset: () => void
  /** The script did not load, or the widget failed. */
  isError: boolean
}

export function useTurnstile({
  siteKey,
  onSuccess,
  onExpire,
  onError,
  action,
  appearance,
  enabled = true,
  scriptSrc = TURNSTILE_SCRIPT_SRC,
}: UseTurnstileOptions): UseTurnstileReturn {
  const { isLoaded, isError } = useLoadScript(enabled ? scriptSrc : '')
  const widgetIdRef = useRef<string | null>(null)
  const callbacksRef = useRef({ onSuccess, onExpire, onError })
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [hasWidgetError, setHasWidgetError] = useState(false)

  useEffect(() => {
    callbacksRef.current = { onSuccess, onExpire, onError }
  }, [onError, onExpire, onSuccess])

  const ref = useCallback((node: HTMLDivElement | null) => {
    setContainer(node)
  }, [])

  useEffect(() => {
    if (!isError) return
    callbacksRef.current.onError?.()
  }, [isError, scriptSrc])

  useEffect(() => {
    if (!isLoaded || !container || !window.turnstile) return
    const fail = () => {
      setHasWidgetError(true)
      callbacksRef.current.onError?.()
    }
    const widgetId = window.turnstile.render(container, {
      sitekey: siteKey,
      ...(action !== undefined && { action }),
      ...(appearance !== undefined && { appearance }),
      callback: (token) => {
        setHasWidgetError(false)
        callbacksRef.current.onSuccess(token)
      },
      'expired-callback': () => callbacksRef.current.onExpire?.(),
      'error-callback': fail,
    })
    if (widgetId === undefined) {
      fail()
      return () => setHasWidgetError(false)
    }
    widgetIdRef.current = widgetId
    return () => {
      widgetIdRef.current = null
      setHasWidgetError(false)
      window.turnstile?.remove(widgetId)
    }
  }, [action, appearance, container, isLoaded, scriptSrc, siteKey])

  const reset = useCallback(() => {
    const widgetId = widgetIdRef.current
    if (!widgetId || !window.turnstile) return
    setHasWidgetError(false)
    window.turnstile.reset(widgetId)
  }, [])

  return { ref, reset, isError: isError || hasWidgetError }
}
