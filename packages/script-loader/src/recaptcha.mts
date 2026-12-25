import { useLoadScript } from './index.mts'

export const RECAPTCHA_ENTERPRISE_SCRIPT_SRC = 'https://www.google.com/recaptcha/enterprise.js'

export interface RecaptchaEnterpriseApi {
  ready: (callback: () => void) => void
  execute: (siteKey: string, options: { action: string }) => PromiseLike<string>
}

declare global {
  interface Window {
    grecaptcha?: { enterprise?: RecaptchaEnterpriseApi }
  }
}

export interface UseRecaptchaEnterpriseOptions {
  /** An empty site key turns reCAPTCHA off and loads no script. */
  siteKey: string
  /** Script URL without its `render` parameter. Defaults to RECAPTCHA_ENTERPRISE_SCRIPT_SRC. */
  scriptSrc?: string
}

export interface UseRecaptchaEnterpriseReturn {
  /**
   * Resolves with a new token for the action, or with null when reCAPTCHA is off, not loaded, or
   * fails. It never rejects: the server decides what a missing token means.
   */
  execute: (action: string) => Promise<string | null>
}

export function useRecaptchaEnterprise({
  siteKey,
  scriptSrc = RECAPTCHA_ENTERPRISE_SCRIPT_SRC,
}: UseRecaptchaEnterpriseOptions): UseRecaptchaEnterpriseReturn {
  useLoadScript(siteKey ? `${scriptSrc}?render=${encodeURIComponent(siteKey)}` : '')

  async function execute(action: string): Promise<string | null> {
    const api = window.grecaptcha?.enterprise
    if (!siteKey || !api) return null
    try {
      await new Promise<void>((resolve) => {
        api.ready(resolve)
      })
      return await api.execute(siteKey, { action })
    } catch {
      return null
    }
  }

  return { execute }
}
