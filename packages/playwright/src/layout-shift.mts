import type { Page } from '@playwright/test'
import type { MonitoredTestInfo } from './monitored-test-info.mts'

export interface StableLayoutOptions {
  /** The total shift that fails the check, at or above. Defaults to 0.01. */
  threshold?: number
}

interface Rect {
  x: number
  y: number
}

interface LayoutShiftEntry {
  hadRecentInput: boolean
  value: number
  sources: Array<{
    node: { nodeName: string; outerHTML?: string } | null
    previousRect: Rect
    currentRect: Rect
  }>
}

interface LayoutShiftGlobal {
  document: { fonts: { ready: Promise<unknown> } }
  requestAnimationFrame: (callback: () => void) => void
  PerformanceObserver: {
    supportedEntryTypes: readonly string[]
    new (callback: () => void): {
      observe: (options: { type: string; buffered: boolean }) => void
      takeRecords: () => LayoutShiftEntry[]
      disconnect: () => void
    }
  }
}

// Runs in the page, so it must not use anything from this module.
async function collectLayoutShifts() {
  const browser = globalThis as unknown as LayoutShiftGlobal
  await browser.document.fonts.ready
  await new Promise<void>((resolve) => {
    browser.requestAnimationFrame(() => browser.requestAnimationFrame(() => resolve()))
  })
  if (!browser.PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
    throw new Error('Layout shift measurement is unavailable in this browser')
  }
  const observer = new browser.PerformanceObserver(() => {})
  observer.observe({ type: 'layout-shift', buffered: true })
  const entries = observer.takeRecords()
  observer.disconnect()
  return entries
    .filter((entry) => !entry.hadRecentInput)
    .map(({ value, sources }) => ({
      value,
      sources: sources.map(({ node, previousRect, currentRect }) => ({
        element: node?.outerHTML?.slice(0, 130) ?? node?.nodeName,
        from: [previousRect.x, previousRect.y],
        to: [currentRect.x, currentRect.y],
      })),
    }))
}

/**
 * Fails when the page's layout has shifted by `threshold` or more since it loaded, not counting
 * shifts that follow user input. Waits for fonts and two frames first, and attaches every shift to
 * the test. Throws in a browser that does not report layout shifts, such as Firefox or WebKit.
 */
export async function expectStableLayout(
  page: Page,
  testInfo: Pick<MonitoredTestInfo, 'attach'>,
  { threshold = 0.01 }: StableLayoutOptions = {},
): Promise<void> {
  const shifts = await page.evaluate(collectLayoutShifts)
  const total = shifts.reduce((sum, shift) => sum + shift.value, 0)
  await testInfo.attach('layout-shifts.json', {
    body: Buffer.from(JSON.stringify({ total, shifts })),
    contentType: 'application/json',
  })
  if (total >= threshold) {
    throw new Error(
      `The layout shifted by ${total}; it must stay below ${threshold}.\n${JSON.stringify(shifts, null, 2)}`,
    )
  }
}
