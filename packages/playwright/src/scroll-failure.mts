import type { Page } from '@playwright/test'

export type AttemptState = 'detached' | 'race-detach' | 'no-box' | 'below-fold'

/** Explain why `scrollToLoadMore` never got the sentinel into view. */
export async function scrollFailureError(
  page: Page,
  {
    sentinelTestId,
    scrollTops,
    attemptStates,
    lastCount,
    lastBox,
  }: {
    sentinelTestId: string
    /** The position before the first wheel, then after each one. */
    scrollTops: number[]
    attemptStates: AttemptState[]
    lastCount: number
    lastBox: unknown
  },
): Promise<Error> {
  const documentState = await page.evaluate(() => ({
    scrollHeight: (
      globalThis as typeof globalThis & {
        document: { documentElement: { scrollHeight: number } }
      }
    ).document.documentElement.scrollHeight,
    innerHeight: (globalThis as typeof globalThis & { window: { innerHeight: number } }).window
      .innerHeight,
  }))
  const initialScrollTop = scrollTops[0]!
  const documentScrolled = scrollTops.at(-1)! > initialScrollTop
  const tally: Record<AttemptState, number> = {
    detached: 0,
    'race-detach': 0,
    'no-box': 0,
    'below-fold': 0,
  }
  for (const s of attemptStates) tally[s] += 1
  const state = !documentScrolled
    ? `the document never scrolled despite ${attemptStates.length} wheel events ` +
      `(scrollTop stayed at ${initialScrollTop}) — the wheel target may have landed on a ` +
      `nested scroll container instead of the document`
    : tally.detached === attemptStates.length
      ? `sentinel was detached from the DOM on every attempt (count()=0 all ` +
        `${attemptStates.length} times) — it never (re)mounted during the scroll loop`
      : `sentinel state varied across ${attemptStates.length} attempts: ` +
        `${tally.detached} detached, ${tally['race-detach']} attached-but-boundingBox-timed-out, ` +
        `${tally['no-box']} attached-but-invisible, ${tally['below-fold']} below-fold`
  return new Error(
    `scrollToLoadMore: sentinel [data-testid="${sentinelTestId}"] did not enter the ` +
      `viewport after ${attemptStates.length} scroll attempts: ${state}. ` +
      `lastCount()=${lastCount}, lastBox=${JSON.stringify(lastBox)}, ` +
      `scrollTop=${scrollTops[0]}->${scrollTops.at(-1)}, ` +
      `documentScrollHeight=${documentState.scrollHeight}, windowInnerHeight=${documentState.innerHeight}`,
  )
}
