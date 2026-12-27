import type { Page } from '@playwright/test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { expectStableLayout } from './layout-shift.mts'

const page = { evaluate: (collect: () => unknown) => collect() } as unknown as Page

function stubBrowser(entries: unknown[], supportedEntryTypes = ['layout-shift']) {
  const observe = vi.fn()
  vi.stubGlobal('document', { fonts: { ready: Promise.resolve() } })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => queueMicrotask(callback))
  vi.stubGlobal(
    'PerformanceObserver',
    class {
      static supportedEntryTypes = supportedEntryTypes
      constructor(callback: () => void) {
        callback()
      }
      observe = observe
      takeRecords = () => entries
      disconnect = () => {}
    },
  )
  return { observe, attach: vi.fn(async () => {}) }
}

const shift = (value: number, node: unknown = null, hadRecentInput = false) => ({
  value,
  hadRecentInput,
  sources: [{ node, previousRect: { x: 0, y: 10 }, currentRect: { x: 0, y: 50 } }],
})

afterEach(() => vi.unstubAllGlobals())

describe('expectStableLayout', () => {
  it('ignores shifts that follow user input and attaches the measured ones', async () => {
    const { attach, observe } = stubBrowser([shift(0.005), shift(0.4, null, true)])
    await expectStableLayout(page, { attach })
    expect(observe).toHaveBeenCalledWith({ type: 'layout-shift', buffered: true })
    expect(attach).toHaveBeenCalledWith('layout-shifts.json', {
      body: Buffer.from(
        '{"total":0.005,"shifts":[{"value":0.005,"sources":[{"from":[0,10],"to":[0,50]}]}]}',
      ),
      contentType: 'application/json',
    })
  })

  it('fails at the threshold, naming the elements that moved', async () => {
    const { attach } = stubBrowser([
      shift(0.25, { nodeName: 'NAV', outerHTML: `<nav>${'x'.repeat(200)}` }),
      shift(0.25, { nodeName: '#text' }),
    ])
    const result = expectStableLayout(page, { attach }, { threshold: 0.5 })
    await expect(result).rejects.toThrow(/shifted by 0\.5; it must stay below 0\.5/)
    await expect(result).rejects.toThrow(`"<nav>${'x'.repeat(125)}"`)
    await expect(result).rejects.toThrow('"#text"')
    expect(attach).toHaveBeenCalledOnce()
    await expect(expectStableLayout(page, { attach }, { threshold: 0.51 })).resolves.toBeUndefined()
  })

  it('uses 0.01 as the default threshold', async () => {
    const { attach } = stubBrowser([shift(0.01)])
    await expect(expectStableLayout(page, { attach })).rejects.toThrow('shifted by 0.01')
  })

  it('throws when the browser does not report layout shifts', async () => {
    const { attach } = stubBrowser([], ['paint'])
    await expect(expectStableLayout(page, { attach })).rejects.toThrow('unavailable')
    expect(attach).not.toHaveBeenCalled()
  })
})
