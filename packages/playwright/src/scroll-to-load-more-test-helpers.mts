import type { Page } from '@playwright/test'

const VIEWPORT = { width: 1280, height: 720 } as const
const ROW_HEIGHT = 100
const PAGE_ROWS = 25
const SENTINEL_HEIGHT = 48

/**
 * A list that loads its next page the moment the sentinel is scrolled into
 * view, so the sentinel is already far away at the helper's next look. A frame
 * runs inside `wheel()`: page observers see the sentinel, then the rows arrive.
 *
 * Like a browser's, a page observer reports a new target once, then only when
 * the target starts or stops intersecting, or its ratio crosses a threshold.
 * Touching the fold intersects with a ratio of 0.
 */
export function createPaginatedPage({
  replaceAfterFirstLook = false,
  brokenWatcher = false,
  brokenSetup = false,
  sentinelStartY = PAGE_ROWS * ROW_HEIGHT,
} = {}) {
  let rows = PAGE_ROWS
  let scrollTop = rows * ROW_HEIGHT - sentinelStartY
  let element = {}
  const observers = new Set<ObserverRecord>()
  const stats = { pagesLoaded: 0, disconnects: 0, disposals: 0, wheelError: false }

  type Callback = (entries: Array<{ intersectionRatio: number }>) => void
  type ObserverRecord = {
    /** Each target's state at its last report. */
    targets: Map<unknown, string>
    thresholds: number[]
    callback: Callback
  }

  const sentinelY = () => rows * ROW_HEIGHT - scrollTop
  const inView = () => sentinelY() < VIEWPORT.height && sentinelY() + SENTINEL_HEIGHT > 0

  /** Report the current sentinel to an observer of it, if its state changed. */
  const notify = ({ targets, thresholds, callback }: ObserverRecord) => {
    if (!targets.has(element)) return
    const top = Math.max(sentinelY(), 0)
    const overlap = Math.min(sentinelY() + SENTINEL_HEIGHT, VIEWPORT.height) - top
    const ratio = Math.max(overlap, 0) / SENTINEL_HEIGHT
    const state = overlap < 0 ? 'out' : `${thresholds.filter((t) => t <= ratio).length}`
    if (targets.get(element) === state) return
    targets.set(element, state)
    callback([{ intersectionRatio: ratio }])
  }

  class FakeIntersectionObserver {
    private readonly record: ObserverRecord
    constructor(callback: Callback, { threshold = [0] }: { threshold?: number[] } = {}) {
      this.record = { targets: new Map(), thresholds: threshold, callback }
      observers.add(this.record)
    }
    observe(target: unknown) {
      if (this.record.targets.has(target)) return
      this.record.targets.set(target, '')
      notify(this.record)
    }
    disconnect() {
      stats.disconnects += 1
      observers.delete(this.record)
    }
  }

  const gone = () => Promise.reject(new Error('execution context was destroyed'))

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
    evaluateHandle: async (fn: (arg: unknown) => unknown, arg: unknown) => {
      if (brokenSetup) return gone()
      const previous = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver
      Object.assign(globalThis, { IntersectionObserver: FakeIntersectionObserver })
      try {
        const value = fn(arg)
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
        for (const observer of observers) notify(observer)
        if (!inView()) return
        rows += PAGE_ROWS
        stats.pagesLoaded += 1
      },
    },
  }

  return { page: page as unknown as Page, stats }
}
