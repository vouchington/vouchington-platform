// @vitest-environment jsdom
import { EventEmitter } from 'node:events'

import type { BrowserContext } from '@playwright/test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { monitorUiErrors, type UiErrorMonitorOptions } from './ui-error-monitor.mts'

// Only what these tests use: importing jsdom's types would add the DOM library to every package.
interface TestElement {
  innerHTML: string
  append: (...nodes: Array<TestElement | string>) => void
  remove: () => void
  setAttribute: (name: string, value: string) => void
}
interface Dom {
  document: {
    body: TestElement
    documentElement: TestElement | null
    location: { href: string }
    createElement: (name: string) => TestElement
    dispatchEvent: (event: Event) => void
  }
  MutationObserver: new (callback: () => void) => { disconnect: () => void }
}
const { document, MutationObserver } = globalThis as unknown as Dom
const URL_SHOWN = document.location.href
const ERROR_PAGE = '[data-pw="error-page"]'

// The page keeps its observer until it unloads, so each test must stop the ones it started.
const observers: Array<{ disconnect: () => void }> = []
function installObserver() {
  vi.stubGlobal(
    'MutationObserver',
    class extends MutationObserver {
      constructor(callback: () => void) {
        super(callback)
        observers.push(this)
      }
    },
  )
}

async function startMonitor(options: Partial<UiErrorMonitorOptions> = {}) {
  installObserver()
  const events = new EventEmitter()
  const context = Object.assign(events, {
    exposeBinding: async (name: string, handler: (source: unknown, record: unknown) => void) =>
      vi.stubGlobal(name, (record: unknown) => handler({}, record)),
    addInitScript: async (script: (argument: unknown) => void, argument: unknown) =>
      script(argument),
  })
  const monitor = await monitorUiErrors(context as unknown as BrowserContext, {
    errorPageSelector: ERROR_PAGE,
    ...options,
  })
  const respond = (status: number, url: string) =>
    events.emit('response', {
      request: () => ({ resourceType: () => 'fetch' }),
      status: () => status,
      url: () => url,
    })
  return { ...monitor, respond }
}

const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve))

function append(html: string) {
  const element = document.createElement('section')
  element.innerHTML = html
  document.body.append(element)
  return element
}

afterEach(() => {
  for (const observer of observers.splice(0)) observer.disconnect()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('monitorUiErrors responses', () => {
  it('reports 5xx responses from loopback hosts until failures() is read', async () => {
    const { failures, respond } = await startMonitor()
    respond(503, 'http://localhost:2900/api/things')
    respond(500, 'http://127.0.0.1:2900/')
    respond(500, 'http://[::1]:2900/')
    respond(404, 'http://localhost:3000/missing')
    respond(500, 'https://example.com/thing')
    const expected = [
      'App 5xx response: 503 fetch http://localhost:2900/api/things',
      'App 5xx response: 500 fetch http://127.0.0.1:2900/',
      'App 5xx response: 500 fetch http://[::1]:2900/',
    ]
    expect(failures()).toStrictEqual(expected)
    respond(500, 'http://localhost:2900/after')
    expect(failures()).toStrictEqual(expected)
  })

  it('skips expected errors every time, even with a global pattern', async () => {
    const { failures, respond } = await startMonitor({
      expectedServerErrors: [{ pattern: /\/api\/flaky/g, reason: 'asserts the 500 path' }],
    })
    respond(500, 'http://localhost:2900/api/flaky')
    respond(500, 'http://localhost:2900/api/flaky')
    expect(failures()).toStrictEqual([])
  })

  it('lets the caller decide which URLs belong to the app', async () => {
    const { failures, respond } = await startMonitor({
      isAppUrl: (url) => url.host === 'app.example',
    })
    respond(500, 'http://localhost:2900/')
    respond(502, 'https://app.example/')
    expect(failures()).toStrictEqual(['App 5xx response: 502 fetch https://app.example/'])
  })
})

describe('monitorUiErrors page errors', () => {
  it('reports an error page that is already rendered, once', async () => {
    append('<main data-pw="error-page"> Something went wrong </main>')
    const { failures } = await startMonitor()
    append('<p>More content</p>').append('and a text node')
    document.body.append('and another')
    await settle()
    expect(failures()).toStrictEqual([`Error page rendered at ${URL_SHOWN}: Something went wrong`])
  })

  it('reports a toast that is gone before the test ends', async () => {
    const { failures } = await startMonitor()
    append('<div data-sonner-toast data-type="error">Could not save</div>').remove()
    await settle()
    expect(failures()).toStrictEqual([`Error toast shown at ${URL_SHOWN}: Could not save`])
  })

  it('waits for the document when the script runs before it exists', async () => {
    const element = vi.spyOn(document, 'documentElement', 'get')
    element.mockReturnValue(null)
    const { failures } = await startMonitor()
    element.mockRestore()
    append('<main data-pw="error-page">Broken</main>')
    document.dispatchEvent(new Event('DOMContentLoaded'))
    expect(failures()).toStrictEqual([`Error page rendered at ${URL_SHOWN}: Broken`])
  })

  it.each([
    ['.crashed', 'class', 'crashed'],
    ['#crashed', 'id', 'crashed'],
    ['[ data-Failed="yes"]', 'data-failed', 'yes'],
    ['#error, .crashed, [data-failed]', 'class', 'crashed'],
    ['#error, .crashed, [data-failed]', 'data-failed', ''],
  ])('sees an element start to match %s', async (errorPageSelector, name, value) => {
    const { failures } = await startMonitor({ errorPageSelector, bindingName: 'recordError' })
    const element = append('Broken')
    await settle()
    expect(failures()).toStrictEqual([])
    element.setAttribute(name, value)
    await settle()
    expect(failures()).toStrictEqual([`Error page rendered at ${URL_SHOWN}: Broken`])
  })

  it.each([
    [{ allowErrorPage: 'renders it' }, `Error toast shown at ${URL_SHOWN}: No`],
    [{ allowErrorToasts: 'asserts it' }, `Error page rendered at ${URL_SHOWN}: Broken`],
  ])('allows only the kind of error that has a reason: %j', async (allowed, reported) => {
    const { failures } = await startMonitor({ errorToastSelector: '.toast', ...allowed })
    append('<p class="toast">No</p><p data-pw="error-page">Broken</p>')
    await settle()
    expect(failures()).toStrictEqual([reported])
  })
})
