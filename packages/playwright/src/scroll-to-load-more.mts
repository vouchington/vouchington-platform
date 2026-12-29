import type { Page } from '@playwright/test'
import { scrollFailureError, type AttemptState } from './scroll-failure.mts'
import { watchSentinelSightings } from './sentinel-sightings.mts'
import { waitForBelowFoldHydration } from './wait-for-hydration.mts'
import { readWindowSize } from './window-size.mts'

const SENTINEL_TEST_ID = 'infinite-scroll-sentinel'
const MAX_SCROLL_ATTEMPTS = 30
const POST_HYDRATION_SCROLL_RETRIES = 3
const BOUNDING_BOX_TIMEOUT_MS = 2_000
const SCROLL_LOOP_BUDGET_MS = 10_000
const DETACHED_REMOUNT_WAIT_MS = 1_000

function readScrollTop(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (
        globalThis as typeof globalThis & {
          document: { scrollingElement: { scrollTop: number } | null }
        }
      ).document.scrollingElement?.scrollTop ?? 0,
  )
}

/** How far to scroll until the box, or as much of it as fits, is in view. */
function hiddenHeight(box: { y: number; height: number }, viewportHeight: number): number {
  return Math.ceil(Math.min(box.y, box.y + box.height - viewportHeight))
}

/**
 * Trigger pagination with a real scroll gesture.
 *
 * The pagination control gates `onLoadMore` behind a one-shot window `scroll`
 * listener plus IntersectionObserver, so this wheels a viewport at a time
 * until the sentinel shows, then by the part still hidden: an observer with a
 * threshold ignores a few pixels. Do not use `scrollIntoViewIfNeeded()`:
 * it is a no-op on an already-visible element and emits no `scroll` event.
 *
 * The next page can load before the helper's next look and push the sentinel
 * away again, so the page also records whether it was ever in view. Scrolling
 * on after that would load another page.
 *
 * After the sentinel is in view, wait for below-fold hydration and issue a
 * net-zero extra scroll so a deferred listener still sees a live event.
 *
 * Probe `count()` before `boundingBox()` and bound `boundingBox()` to
 * {@link BOUNDING_BOX_TIMEOUT_MS} so a detached sentinel cannot consume the
 * action timeout. The loop is also bounded by
 * {@link SCROLL_LOOP_BUDGET_MS}; a detached attempt waits up to
 * {@link DETACHED_REMOUNT_WAIT_MS} for remount.
 *
 * The pagination control unmounts the sentinel when `hasNextPage` becomes false.
 * If this helper already saw the sentinel attached (typically below the fold)
 * and it stays gone after that remount wait, pagination already loaded the
 * last page. Treating that as failure flakes the scroll-gated specs.
 */
export async function scrollToLoadMore(
  page: Page,
  { sentinelTestId = SENTINEL_TEST_ID }: { sentinelTestId?: string } = {},
): Promise<void> {
  const sentinel = page.getByTestId(sentinelTestId)
  const { width, height: viewportHeight } = page.viewportSize() ?? (await readWindowSize(page))

  await page.mouse.move(width / 2, viewportHeight / 2)

  let sentinelInView = false
  let lastPageConsumedSentinel = false
  let sawSentinelAttached = false
  let lastCount = 0
  let lastBox: Awaited<ReturnType<typeof sentinel.boundingBox>> = null
  const initialScrollTop = await readScrollTop(page)
  const scrollTops: number[] = [initialScrollTop]
  const attemptStates: AttemptState[] = []
  const sightings = await watchSentinelSightings(page, sentinel, BOUNDING_BOX_TIMEOUT_MS)
  const loopDeadline = Date.now() + SCROLL_LOOP_BUDGET_MS
  try {
    for (let attempt = 0; attempt < MAX_SCROLL_ATTEMPTS && Date.now() < loopDeadline; attempt++) {
      let wheelDistance = viewportHeight
      // oxlint-disable-next-line no-await-in-loop -- count() must resolve before deciding whether to probe further
      lastCount = await sentinel.count()
      if (lastCount > 0) {
        sawSentinelAttached = true
        // oxlint-disable-next-line no-await-in-loop -- must watch this element before wheeling toward it
        await sightings.watch()
        let boundingBoxTimedOut = false
        // oxlint-disable-next-line no-await-in-loop -- bounded so a count()/boundingBox() detach race can't consume the full action timeout
        lastBox = await sentinel.boundingBox({ timeout: BOUNDING_BOX_TIMEOUT_MS }).catch(() => {
          boundingBoxTimedOut = true
          return null
        })
        if (lastBox && lastBox.y < viewportHeight) {
          sentinelInView = true
          wheelDistance = hiddenHeight(lastBox, viewportHeight)
          if (wheelDistance <= 0) break
          // oxlint-disable-next-line no-await-in-loop -- read after the look, so no sighting is missed
        } else if (sentinelInView || (await sightings.seen())) {
          sentinelInView = true
          break // the list grew, so following it would load another page
        }
        attemptStates.push(lastBox ? 'below-fold' : boundingBoxTimedOut ? 'race-detach' : 'no-box')
      } else {
        lastBox = null
        attemptStates.push('detached')
        // oxlint-disable-next-line no-await-in-loop -- bounded wait gives a transient detach real time to remount
        await sentinel
          .waitFor({ state: 'attached', timeout: DETACHED_REMOUNT_WAIT_MS })
          .catch(() => undefined)
        // oxlint-disable-next-line no-await-in-loop -- remount vs last-page unmount must be distinguished before wheeling
        lastCount = await sentinel.count()
        if (lastCount > 0) continue
        if (sawSentinelAttached) {
          lastPageConsumedSentinel = true
          break
        }
      }
      // oxlint-disable-next-line no-await-in-loop -- scrolling all at once would overshoot the sentinel
      await page.mouse.wheel(0, wheelDistance)
      // oxlint-disable-next-line no-await-in-loop -- records this attempt's post-wheel position for diagnosis
      scrollTops.push(await readScrollTop(page))
    }
    // The last wheel has no look after it.
    sentinelInView ||= await sightings.seen()
  } finally {
    await sightings.stop()
  }

  if (!sentinelInView && !lastPageConsumedSentinel) {
    throw await scrollFailureError(page, {
      sentinelTestId,
      scrollTops,
      attemptStates,
      lastCount,
      lastBox,
    })
  }

  if (!sentinelInView) return

  for (let retry = 0; retry < POST_HYDRATION_SCROLL_RETRIES; retry++) {
    // oxlint-disable-next-line no-await-in-loop -- each retry must wait for hydration to catch up first
    await waitForBelowFoldHydration(page)
    // oxlint-disable-next-line no-await-in-loop -- must complete before the wheel-forward below
    await page.mouse.wheel(0, -50)
    // oxlint-disable-next-line no-await-in-loop -- closes the net-zero scroll pair for this retry
    await page.mouse.wheel(0, 50)
  }
}

/**
 * Force `main` to exceed the viewport height before hydration, so
 * the pagination control's short-page escape hatch (which auto-loads when
 * `document.documentElement.scrollHeight <= window.innerHeight`) cannot open
 * the pagination gate on its own. Use this alongside `scrollToLoadMore(page)`
 * so a scroll-triggered pagination test exercises the scroll-gated path
 * deterministically rather than depending on whichever seeded content happens
 * to render.
 */
export async function forceMainScrollableBeforeHydration(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const styleId = 'pw-force-scrollable-main'
    const document = (
      globalThis as typeof globalThis & {
        document: {
          addEventListener: (type: string, listener: () => void, options: { once: boolean }) => void
          createElement: (tag: string) => { id: string; textContent: string }
          documentElement: { append: (node: unknown) => void } | null
          getElementById: (id: string) => unknown
          head: { append: (node: unknown) => void } | null
          readyState: string
        }
      }
    ).document

    const installStyle = () => {
      if (document.getElementById(styleId)) return
      const styleRoot = document.head ?? document.documentElement
      if (!styleRoot) return

      const style = document.createElement('style')
      style.id = styleId
      style.textContent = 'main { min-height: 180vh !important; }'
      styleRoot.append(style)
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', installStyle, { once: true })
    }
    installStyle()
  })
}
