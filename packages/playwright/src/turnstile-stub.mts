import type { Page } from '@playwright/test'

/**
 * Fulfill the Cloudflare Turnstile script with a synthetic `window.turnstile`
 * that resolves the widget in a microtask. Background traffic from the real
 * script can keep `networkidle` from settling. The synthetic widget implements
 * render, reset, remove, and getResponse. Callers that reject the token on
 * the server should mock that request.
 */

const TURNSTILE_API_PATTERN = '**/turnstile/v0/api.js**'

export const DEFAULT_TURNSTILE_STUB_TOKEN = 'PLAYWRIGHT_TURNSTILE_TOKEN'
export const DEFAULT_TURNSTILE_STUB_ATTRIBUTE = 'data-pw'

export interface TurnstileStubOptions {
  attributeName?: string
  token?: string
}

function renderTurnstileStubScript(token: string, attributeName: string) {
  return `
;(function () {
  if (window.turnstile) return
  var fakeToken = ${JSON.stringify(token)}
  var handlers = new Map()
  window.turnstile = {
    render: function (container, params) {
      var id = 'pw-' + Math.random().toString(36).slice(2)
      if (typeof container === 'string') container = document.querySelector(container)
      if (!container) throw new Error('Turnstile container not found')
      container.replaceChildren()
      var widget = document.createElement('div')
      widget.setAttribute('role', 'group')
      widget.setAttribute('aria-label', 'Cloudflare Turnstile verification')
      widget.setAttribute(${JSON.stringify(attributeName)}, 'turnstile-widget')
      widget.textContent = 'Cloudflare Turnstile verification'
      container.appendChild(widget)
      handlers.set(id, params)
      queueMicrotask(function () {
        try { params && params.callback && params.callback(fakeToken) } catch (_) {}
      })
      return id
    },
    reset: function (id) {
      var params = handlers.get(id)
      if (!params) return
      queueMicrotask(function () {
        try { params.callback && params.callback(fakeToken) } catch (_) {}
      })
    },
    remove: function (id) { handlers.delete(id) },
    getResponse: function () { return fakeToken },
  }
})();
`
}

const installedScripts = new WeakMap<Page, string>()

/**
 * Install the stub for the next load of the Turnstile script. A repeated call without options keeps
 * the installed stub, so `navigateTo` does not replace a customized one. Different options replace it.
 */
export async function installTurnstileStub(
  page: Page,
  options: TurnstileStubOptions = {},
): Promise<void> {
  const installed = installedScripts.get(page)
  const customized = options.token !== undefined || options.attributeName !== undefined
  if (installed !== undefined && !customized) return
  const token = options.token ?? DEFAULT_TURNSTILE_STUB_TOKEN
  const attributeName = options.attributeName ?? DEFAULT_TURNSTILE_STUB_ATTRIBUTE
  const body = renderTurnstileStubScript(token, attributeName)
  if (installed === body) return
  // Playwright runs the newest matching route first, so this one replaces an earlier stub.
  await page.route(TURNSTILE_API_PATTERN, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body,
    }),
  )
  installedScripts.set(page, body)
}
