import { describe, expect, it } from 'vitest'
import { scrollToLoadMore } from './scroll-to-load-more.mts'
import { createPaginatedPage } from './scroll-to-load-more-test-helpers.mts'

describe('scrollToLoadMore when the next page loads before the next look', () => {
  it('stops after exactly one page', async () => {
    const { page, stats } = createPaginatedPage()

    await scrollToLoadMore(page)

    expect(stats.pagesLoaded).toBe(1)
    expect(stats).toMatchObject({ disconnects: 1, disposals: 1 })
  })

  it('records a sentinel first watched exactly at the bottom edge', async () => {
    const { page, stats } = createPaginatedPage({ sentinelStartY: 720 })

    await scrollToLoadMore(page)

    expect(stats.pagesLoaded).toBe(1)
  })

  it('watches a sentinel that replaced the first one', async () => {
    const { page, stats } = createPaginatedPage({ replaceAfterFirstLook: true })

    await scrollToLoadMore(page)

    expect(stats.pagesLoaded).toBe(1)
  })

  it('does not count an earlier sighting in a later call', async () => {
    const { page, stats } = createPaginatedPage()

    await scrollToLoadMore(page)
    await scrollToLoadMore(page)

    expect(stats.pagesLoaded).toBe(2)
  })

  it('goes by its own looks when the watcher fails', async () => {
    const { page } = createPaginatedPage({ brokenWatcher: true })

    await expect(scrollToLoadMore(page)).rejects.toThrow(/did not enter the viewport/)
  })

  it('goes by its own looks when the watcher cannot be created', async () => {
    const { page } = createPaginatedPage({ brokenSetup: true })

    await expect(scrollToLoadMore(page)).rejects.toThrow(/did not enter the viewport/)
  })

  it('stops watching when it throws', async () => {
    const { page, stats } = createPaginatedPage()
    stats.wheelError = true

    await expect(scrollToLoadMore(page)).rejects.toThrow('page closed')

    expect(stats).toMatchObject({ disconnects: 1, disposals: 1 })
  })
})
