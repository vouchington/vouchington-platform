import type { Page } from '@playwright/test'

const VIEWPORT = { width: 1280, height: 720 } as const
const ROW_HEIGHT = 100
const PAGE_ROWS = 25
const SENTINEL_HEIGHT = 48

/**
 * A list that loads its next page the moment the sentinel is scrolled into
 * view, so the sentinel is already far away at the helper's next look. A frame
 * runs inside `wheel()`: page observers see the sentinel, then the rows arrive.
 */
export function createPaginatedPage({ replaceAfterFirstLook = false, brokenWatcher = false } = {}) {
  let rows = PAGE_ROWS
  let scrollTop = 0
  let element = {}
  const observers = new Set<{ targets: Set<unknown>; callback: Callback }>()
  const stats = { pagesLoaded: 0, disconnects: 0, disposals: 0, wheelError: false }

  type Callback = (entries: Array<{ intersectionRatio: number }>) => void
  class FakeIntersectionObserver {
    private readonly record: { targets: Set<unknown>; callback: Callback }
    constructor(callback: Callback) {
      this.record = { targets: new Set(), callback }
      observers.add(this.record)
    }
    observe(target: unknown) {
      this.record.targets.add(target)
    }
    disconnect() {
      stats.disconnects += 1
      observers.delete(this.record)
    }
  }

  const gone = () => Promise.reject(new Error('execution context was destroyed'))
  const sentinelY = () => rows * ROW_HEIGHT - scrollTop
  const inView = () => sentinelY() < VIEWPORT.height && sentinelY() + SENTINEL_HEIGHT > 0

  let looks = 0
  const sentinel = {
    count: async () => 1,
    boundingBox: async () => {
      const box = { x: 0, y: sentinelY(), width: 120, height: SENTINEL_HEIGHT }
      looks += 1
      if (replaceAfterFirstLook && looks === 1) element = {}
      return box
    },
    evaluate: async (fn: (target: unknown, arg: unknown) => unknown, handle: { value: unknown }) =>
      brokenWatcher ? gone() : fn(element, handle.value),
  }

  const page = {
    getByTestId: () => sentinel,
    viewportSize: () => VIEWPORT,
    evaluate: async () => scrollTop,
    evaluateHandle: async (fn: () => unknown) => {
      const previous = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver
      Object.assign(globalThis, { IntersectionObserver: FakeIntersectionObserver })
      try {
        const value = fn()
        return {
          value,
          evaluate: async (read: (target: unknown) => unknown) =>
            brokenWatcher ? gone() : read(value),
          dispose: async () => {
            if (brokenWatcher) return gone()
            stats.disposals += 1
          },
        }
      } finally {
        Object.assign(globalThis, { IntersectionObserver: previous })
      }
    },
    mouse: {
      move: async () => undefined,
      wheel: async (_x: number, y: number) => {
        if (stats.wheelError) throw new Error('page closed')
        scrollTop += y
        if (!inView()) return
        for (const { targets, callback } of observers) {
          if (targets.has(element)) callback([{ intersectionRatio: 1 }])
        }
        rows += PAGE_ROWS
        stats.pagesLoaded += 1
      },
    },
  }

  return { page: page as unknown as Page, stats }
}
