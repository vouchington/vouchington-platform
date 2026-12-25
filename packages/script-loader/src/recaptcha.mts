import { useLoadScript } from './index.mts'

export const RECAPTCHA_ENTERPRISE_SCRIPT_SRC = 'https://www.google.com/recaptcha/enterprise.js'

const DEFAULT_TIMEOUT_MS = 10_000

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
  /** How long `execute` waits for the library before it resolves null. Defaults to 10 seconds. */
  timeoutMs?: number
}

export interface UseRecaptchaEnterpriseReturn {
  /**
   * Resolves with a new token for the action, or with null when reCAPTCHA is off, not loaded, too
   * slow, or fails. It never rejects: the server decides what a missing token means.
   */
  execute: (action: string) => Promise<string | null>
}

export function useRecaptchaEnterprise({
  siteKey,
  scriptSrc = RECAPTCHA_ENTERPRISE_SCRIPT_SRC,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: UseRecaptchaEnterpriseOptions): UseRecaptchaEnterpriseReturn {
  const separator = scriptSrc.includes('?') ? '&' : '?'
  useLoadScript(siteKey ? `${scriptSrc}${separator}render=${encodeURIComponent(siteKey)}` : '')

  async function execute(action: string): Promise<string | null> {
    const api = window.grecaptcha?.enterprise
    if (!siteKey || !api) return null
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs)
    })
    try {
      return await Promise.race([requestToken(api, siteKey, action), deadline])
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  return { execute }
}

async function requestToken(
  api: RecaptchaEnterpriseApi,
  siteKey: string,
  action: string,
): Promise<string> {
  await new Promise<void>((resolve) => {
    api.ready(resolve)
  })
  return api.execute(siteKey, { action })
}
