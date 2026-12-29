import type { Locator, Page } from '@playwright/test'

type Observer = { observe: (element: unknown) => void; disconnect: () => void }
type Sightings = { seen: boolean; observer: Observer }
type ObserverConstructor = new (
  callback: (entries: Array<{ intersectionRatio: number }>) => void,
  options: { threshold: number[] },
) => Observer

/**
 * A sentinel that only touches the fold intersects with a ratio of 0. Without a
 * threshold just above that, scrolling it into view reports nothing new.
 */
const THRESHOLDS = [0, 0.000001]

/**
 * Remember inside the page whether a sentinel was ever in view, so a next page
 * that loads between two looks, and pushes the sentinel away, is not missed.
 *
 * Any part in view counts, as it does when the helper looks for itself. The
 * record lives in a handle, so nothing is written to the app's elements and
 * one call never reads another's sightings.
 *
 * Failures are ignored: the helper then has only its own looks to go by.
 */
export async function watchSentinelSightings(page: Page, sentinel: Locator, timeout: number) {
  const handle = await page
    .evaluateHandle((threshold) => {
      const { IntersectionObserver } = globalThis as typeof globalThis & {
        IntersectionObserver: ObserverConstructor
      }
      const sightings: Sightings = {
        seen: false,
        observer: new IntersectionObserver(
          (entries) => {
            sightings.seen ||= entries.some((entry) => entry.intersectionRatio > 0)
          },
          { threshold },
        ),
      }
      return sightings
    }, THRESHOLDS)
    .catch(() => undefined)
  if (!handle) {
    return {
      watch: async (): Promise<void> => undefined,
      seen: async () => false,
      stop: async (): Promise<void> => undefined,
    }
  }

  return {
    /** Watch the current element. A no-op for one that is already watched. */
    watch: () =>
      sentinel
        .evaluate(
          (element, sightings) => (sightings as Sightings).observer.observe(element),
          handle,
          { timeout },
        )
        .catch(() => undefined),
    seen: () => handle.evaluate((sightings) => sightings.seen).catch(() => false),
    async stop(): Promise<void> {
      await handle.evaluate((sightings) => sightings.observer.disconnect()).catch(() => undefined)
      await handle.dispose().catch(() => undefined)
    },
  }
}
