import type { Page } from '@playwright/test'

/** The page's own window size, for contexts that disable viewport emulation (`viewport: null`). */
export function readWindowSize(page: Page): Promise<{ width: number; height: number }> {
  return page.evaluate(() => {
    const { window } = globalThis as typeof globalThis & {
      window: { innerHeight: number; innerWidth: number }
    }
    return { width: window.innerWidth, height: window.innerHeight }
  })
}
