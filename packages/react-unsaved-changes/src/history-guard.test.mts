// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { discardChangesAndGoBack, installHistoryGuard, useUnsavedChanges } from './index.mts'

const push = vi.fn<(href: string) => void>()
const onError = vi.fn<(error: unknown) => void>()

describe('history traversal', () => {
  let listeners: AbortController
  let uninstall: () => void
  beforeEach(() => {
    listeners = new AbortController()
    onError.mockClear()
  })

  function historyGuard(index = 1) {
    const routed = vi.fn<() => void>()
    const traverseTo = vi.fn<
      (key: string) => { committed: Promise<void>; finished: Promise<void> }
    >(() => ({
      committed: Promise.resolve(),
      finished: Promise.resolve(),
    }))
    const browser = Object.assign(new EventTarget(), {
      currentEntry: { key: 'form', index, url: new URL('/news?rss_item=1', location.href).href },
      entries: () => [{ key: 'previous' }, { key: 'form' }, { key: 'next' }],
      traverseTo,
    })
    vi.stubGlobal('navigation', browser)
    uninstall = installHistoryGuard({ onError })
    window.addEventListener('popstate', routed, { signal: listeners.signal })
    function visit(key: string, path: string) {
      const from = browser.currentEntry
      browser.currentEntry = { key, index, url: new URL(path, location.href).href }
      browser.dispatchEvent(
        Object.assign(new Event('currententrychange'), { from, navigationType: 'traverse' }),
      )
      browser.dispatchEvent(
        Object.assign(new Event('currententrychange'), {
          from: browser.currentEntry,
          navigationType: 'replace',
        }),
      )
      fireEvent(window, new PopStateEvent('popstate'))
    }
    return { visit, traverseTo, routed, browser }
  }

  afterEach(() => {
    cleanup()
    uninstall()
    listeners.abort()
    vi.unstubAllGlobals()
  })

  it('lets Cancel discard a dirty form by going to the preceding entry', () => {
    const { visit, traverseTo, routed } = historyGuard()
    const { result } = renderHook(() => useUnsavedChanges(true, push))
    const back = vi.fn<() => void>()
    discardChangesAndGoBack(back)
    expect(back).not.toHaveBeenCalled()
    expect(traverseTo).toHaveBeenCalledExactlyOnceWith('previous')
    visit('previous', '/posts')
    expect(routed).toHaveBeenCalledTimes(1)
    expect(result.current.open).toBe(false)
  })

  it.each([
    { dirty: false, index: 1, reason: 'without an active guard' },
    { dirty: true, index: 0, reason: 'without a previous entry' },
  ])('falls back to the router $reason and still guards a later Back', ({ dirty, index }) => {
    const { visit, traverseTo } = historyGuard(index)
    const { result, rerender } = renderHook(
      (changed: boolean) => useUnsavedChanges(changed, push),
      {
        initialProps: dirty,
      },
    )
    const back = vi.fn<() => void>()
    discardChangesAndGoBack(back)
    expect(back).toHaveBeenCalledTimes(1)
    expect(traverseTo).not.toHaveBeenCalled()
    rerender(true)
    visit('previous', '/posts')
    expect(traverseTo).toHaveBeenCalledExactlyOnceWith('form')
    visit('form', '/news?rss_item=1')
    expect(result.current.open).toBe(true)
  })

  it('asks on a real Back after Cancel was interrupted', async () => {
    const { visit, traverseTo } = historyGuard()
    const { result } = renderHook(() => useUnsavedChanges(true, push))
    const failed = Promise.reject(new DOMException('Interrupted', 'AbortError'))
    traverseTo.mockReturnValueOnce({ committed: failed, finished: failed })
    discardChangesAndGoBack(vi.fn<() => void>())
    await expect(failed).rejects.toHaveProperty('name', 'AbortError')
    visit('previous', '/posts')
    expect(traverseTo).toHaveBeenLastCalledWith('form')
    visit('form', '/news?rss_item=1')
    expect(result.current.open).toBe(true)
  })

  it('restores once for two dirty forms and replays the chosen entry only on Leave', () => {
    const { visit, traverseTo, routed } = historyGuard()
    const { result } = renderHook(() => [
      useUnsavedChanges(true, push),
      useUnsavedChanges(true, push),
    ])
    visit('next', '/topics')
    expect(traverseTo).toHaveBeenCalledExactlyOnceWith('form')
    visit('form', '/news?rss_item=1')
    expect(result.current.map((guard) => guard.open)).toEqual([true, false])
    expect(routed).not.toHaveBeenCalled()
    act(() => result.current[0]!.cancel())
    visit('next', '/topics')
    visit('form', '/news?rss_item=1')
    act(() => result.current[0]!.handleLeave())
    expect(traverseTo.mock.calls).toEqual([['form'], ['form'], ['next']])
    visit('next', '/topics')
    expect(routed).toHaveBeenCalledTimes(1)
    expect(result.current.every((guard) => !guard.open)).toBe(true)
  })

  it('guards a query that closes an article, allows fragments and stops after save', () => {
    const { visit, traverseTo, routed } = historyGuard()
    const { result, rerender } = renderHook((dirty: boolean) => useUnsavedChanges(dirty, push), {
      initialProps: true,
    })
    visit('hash', '/news?rss_item=1#title')
    visit('list', '/news')
    expect(traverseTo).toHaveBeenCalledExactlyOnceWith('hash')
    visit('hash', '/news?rss_item=1#title')
    expect(result.current.open).toBe(true)
    rerender(false)
    visit('list', '/news')
    expect(result.current.open).toBe(false)
    expect(routed).toHaveBeenCalledTimes(2)
  })

  it('keeps the original entry and last destination through overlapping traversals', async () => {
    const { visit, traverseTo, routed } = historyGuard()
    const { result } = renderHook(() => useUnsavedChanges(true, push))
    const first = Promise.withResolvers<void>()
    traverseTo.mockReturnValueOnce({ committed: first.promise, finished: first.promise })
    visit('middle', '/topics')
    visit('last', '/posts')
    first.reject(new DOMException('Interrupted', 'AbortError'))
    await first.promise.catch(() => undefined)
    expect(traverseTo.mock.calls).toEqual([['form'], ['form']])
    visit('form', '/news?rss_item=1')
    expect(result.current.open).toBe(true)
    expect(routed).not.toHaveBeenCalled()
    act(() => result.current.handleLeave())
    expect(traverseTo).toHaveBeenLastCalledWith('last')
    expect(onError).not.toHaveBeenCalled()
  })

  it('clears a failed restore and reports a missing entry once', async () => {
    const { visit, traverseTo, routed } = historyGuard()
    const { result } = renderHook(() => useUnsavedChanges(true, push))
    const error = new DOMException('Missing entry', 'InvalidStateError')
    const failed = Promise.reject(error)
    traverseTo.mockReturnValueOnce({ committed: failed, finished: failed })
    visit('list', '/news')
    await failed.catch(() => undefined)
    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
    visit('form', '/news?rss_item=1')
    expect(routed).toHaveBeenCalledTimes(1)
    expect(result.current.open).toBe(false)
  })

  it('asks again after an interrupted Leave', async () => {
    const { visit, traverseTo } = historyGuard()
    const { result } = renderHook(() => useUnsavedChanges(true, push))
    visit('next', '/topics')
    visit('form', '/news?rss_item=1')
    const finished = Promise.reject(new DOMException('Interrupted', 'AbortError'))
    traverseTo.mockReturnValueOnce({ committed: Promise.resolve(), finished })
    act(() => result.current.handleLeave())
    await finished.catch(() => undefined)
    visit('next', '/topics')
    expect(traverseTo).toHaveBeenLastCalledWith('form')
    expect(onError).not.toHaveBeenCalled()
  })

  it('goes back through the router when the guard is not installed', () => {
    const { traverseTo } = historyGuard()
    uninstall()
    renderHook(() => useUnsavedChanges(true, push))
    const back = vi.fn<() => void>()
    discardChangesAndGoBack(back)
    expect(back).toHaveBeenCalledTimes(1)
    expect(traverseTo).not.toHaveBeenCalled()
  })

  it('does not report a failure after it is removed', async () => {
    const { visit, traverseTo } = historyGuard()
    renderHook(() => useUnsavedChanges(true, push))
    const failed = Promise.reject(new Error('gone'))
    traverseTo.mockReturnValueOnce({ committed: failed, finished: failed })
    visit('list', '/news')
    uninstall()
    await failed.catch(() => undefined)
    expect(onError).not.toHaveBeenCalled()
  })

  it('leaves an entry without an address to the router', () => {
    const { visit, traverseTo, routed, browser } = historyGuard()
    Object.assign(browser.currentEntry, { url: null })
    renderHook(() => useUnsavedChanges(true, push))
    visit('list', '/news')
    expect(routed).toHaveBeenCalledTimes(1)
    expect(traverseTo).not.toHaveBeenCalled()
  })

  it('guards the new entry after the form pushes one', () => {
    const { visit, traverseTo, browser } = historyGuard()
    renderHook(() => useUnsavedChanges(true, push))
    browser.currentEntry = { key: 'step', index: 2, url: new URL('/step', location.href).href }
    browser.dispatchEvent(
      Object.assign(new Event('currententrychange'), { navigationType: 'push' }),
    )
    visit('form', '/news?rss_item=1')
    expect(traverseTo).toHaveBeenCalledExactlyOnceWith('step')
  })

  it('guards the entry it left for when the form stays mounted with changes', () => {
    const { visit, traverseTo } = historyGuard()
    const { result } = renderHook(() => useUnsavedChanges(true, push))
    visit('list', '/news')
    visit('form', '/news?rss_item=1')
    act(() => result.current.handleLeave())
    visit('list', '/news')
    traverseTo.mockClear()

    visit('form', '/news?rss_item=1')
    expect(traverseTo).toHaveBeenCalledExactlyOnceWith('list')
  })
})
