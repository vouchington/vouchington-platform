import type { BrowserContext, Response } from '@playwright/test'

export interface ExpectedServerError {
  pattern: RegExp
  reason: string
}

export interface UiErrorMonitorOptions {
  /** Matches the root element of an error page. Avoid sibling selectors: they can be missed. */
  errorPageSelector: string
  /** Matches an error toast. Defaults to an error toast from sonner. */
  errorToastSelector?: string
  /** The reason this test may show an error page. */
  allowErrorPage?: string | undefined
  /** The reason this test may show error toasts. */
  allowErrorToasts?: string | undefined
  expectedServerErrors?: readonly ExpectedServerError[]
  /** Whether a 5xx response from this URL is the app's own. Defaults to loopback hosts. */
  isAppUrl?: (url: URL) => boolean
  /** The page global that receives records. Change it only when the default name is taken. */
  bindingName?: string
}

interface UiErrorRecord {
  kind: 'error-page' | 'error-toast'
  text: string
  url: string
}

interface ObserverArguments {
  attributeFilter: string[]
  bindingName: string
  selectors: Array<[UiErrorRecord['kind'], string]>
}

interface BrowserElement {
  matches: (selector: string) => boolean
  querySelectorAll: (selector: string) => Iterable<BrowserElement>
  textContent: string
}

type ObserverGlobal = Record<string, (record: UiErrorRecord) => void> & {
  document: {
    documentElement: BrowserElement | null
    addEventListener: (type: string, listener: () => void, options: { once: boolean }) => void
  }
  location: { href: string }
  Element: new () => BrowserElement
  MutationObserver: new (
    callback: (mutations: Array<{ target: unknown; addedNodes: Iterable<unknown> }>) => void,
  ) => { observe: (target: unknown, options: object) => void }
}

const SONNER_ERROR_TOAST = '[data-sonner-toast][data-type="error"]'
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

// Runs in the page, so it must not use anything from this module. Observing mutations also catches
// a toast that is dismissed before the test could look for it.
function observeUiErrors({ attributeFilter, bindingName, selectors }: ObserverArguments): void {
  const browser = globalThis as unknown as ObserverGlobal
  const { document } = browser
  const seen = new WeakSet<BrowserElement>()
  const scan = (root: unknown) => {
    if (!(root instanceof browser.Element)) return
    for (const [kind, selector] of selectors) {
      const elements = root.matches(selector) ? [root] : root.querySelectorAll(selector)
      for (const element of elements) {
        if (seen.has(element)) continue
        seen.add(element)
        const text = element.textContent.trim().slice(0, 300)
        browser[bindingName]!({ kind, text, url: browser.location.href })
      }
    }
  }
  const observer = new browser.MutationObserver((mutations) => {
    for (const { target, addedNodes } of mutations) {
      scan(target)
      for (const node of addedNodes) scan(node)
    }
  })
  const start = () => {
    scan(document.documentElement)
    observer.observe(document.documentElement, {
      attributeFilter,
      attributes: true,
      childList: true,
      subtree: true,
    })
  }
  if (document.documentElement) start()
  else document.addEventListener('DOMContentLoaded', start, { once: true })
}

/** The attributes that can change whether a selector matches. Naming too many is harmless. */
function selectorAttributes(selectors: string): string[] {
  const names = [...selectors.matchAll(/\[\s*([\w-]+)/g)].map(([, name]) => name!.toLowerCase())
  if (selectors.includes('.')) names.push('class')
  if (selectors.includes('#')) names.push('id')
  return [...new Set(names)]
}

/**
 * Records error toasts, error pages, and 5xx responses from the app in every page of `context`.
 * Install it before the first navigation, once per context. `failures()` stops watching responses
 * and returns one line for each error that no option allows.
 */
export async function monitorUiErrors(
  context: BrowserContext,
  {
    errorPageSelector,
    errorToastSelector = SONNER_ERROR_TOAST,
    allowErrorPage,
    allowErrorToasts,
    expectedServerErrors = [],
    isAppUrl = (url) => LOOPBACK_HOSTS.has(url.hostname),
    bindingName = '__recordUiError',
  }: UiErrorMonitorOptions,
): Promise<{ failures: () => string[] }> {
  const uiErrors: UiErrorRecord[] = []
  const serverErrors: string[] = []

  const onResponse = (response: Response) => {
    const url = response.url()
    if (response.status() < 500 || !isAppUrl(new URL(url))) return
    // `search` ignores the lastIndex that a global or sticky pattern keeps between `test` calls.
    if (expectedServerErrors.some(({ pattern }) => url.search(pattern) !== -1)) return
    serverErrors.push(`${response.status()} ${response.request().resourceType()} ${url}`)
  }
  context.on('response', onResponse)
  await context.exposeBinding(bindingName, (_source, record: UiErrorRecord) => {
    uiErrors.push(record)
  })
  await context.addInitScript(observeUiErrors, {
    attributeFilter: selectorAttributes(`${errorPageSelector} ${errorToastSelector}`),
    bindingName,
    selectors: [
      ['error-toast', errorToastSelector],
      ['error-page', errorPageSelector],
    ],
  } satisfies ObserverArguments)

  return {
    failures() {
      context.off('response', onResponse)
      const failures = serverErrors.map((entry) => `App 5xx response: ${entry}`)
      for (const { kind, text, url } of uiErrors) {
        if (kind === 'error-page' && !allowErrorPage) {
          failures.push(`Error page rendered at ${url}: ${text}`)
        } else if (kind === 'error-toast' && !allowErrorToasts) {
          failures.push(`Error toast shown at ${url}: ${text}`)
        }
      }
      return failures
    },
  }
}
