// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { createElement as h, type AnchorHTMLAttributes } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requestNavigation, useUnsavedChanges } from './index.mts'

const push = vi.fn<(href: string) => void>()
// jsdom cannot follow a link. The hook runs first, in the capture phase.
const stay = (event: Event) => event.preventDefault()

function guard(initialProps = true) {
  return renderHook((dirty: boolean) => useUnsavedChanges(dirty, push), { initialProps })
}

function clickLink(
  props: AnchorHTMLAttributes<HTMLAnchorElement> & { [data: `data-${string}`]: string },
  init?: MouseEventInit,
) {
  const { container, unmount } = render(h('a', props, h('span', null, 'Link')))
  fireEvent.click(container.querySelector('span') as HTMLElement, init)
  unmount()
}

describe('useUnsavedChanges', () => {
  beforeEach(() => {
    push.mockClear()
    document.addEventListener('click', stay)
  })
  afterEach(() => {
    document.removeEventListener('click', stay)
    cleanup()
  })

  it('asks before a link leaves, and goes there on Leave', () => {
    const { result } = guard()
    clickLink({ href: '/topics?sort=new#top' })
    expect(result.current.open).toBe(true)
    expect(push).not.toHaveBeenCalled()

    act(() => result.current.cancel())
    expect(result.current.open).toBe(false)

    clickLink({ href: '/topics?sort=new#top', target: '_self' })
    act(() => result.current.handleLeave())
    expect(push).toHaveBeenCalledExactlyOnceWith('/topics?sort=new#top')
    expect(result.current.open).toBe(false)
  })

  it.each([
    ['opens a new tab', { href: '/topics', target: '_blank' }, {}],
    ['is opened with a modifier key', { href: '/topics' }, { ctrlKey: true }],
    ['is pressed with another button', { href: '/topics' }, { button: 1 }],
    ['downloads a file', { href: '/export', download: '' }, {}],
    ['discards the changes', { href: '/cards', 'data-discards-changes': '' }, {}],
    ['goes to another site', { href: 'https://example.org/' }, {}],
    ['only changes the hash', { href: '#title' }, {}],
    ['has no address', {}, {}],
  ])('does not ask when a link %s', (_reason, props, init) => {
    const { result } = guard()
    clickLink(props, init)
    expect(result.current.open).toBe(false)
  })

  it('asks before requestNavigation, once for two forms, and not after a save', () => {
    const { result, rerender } = renderHook(
      (dirty: boolean) => [useUnsavedChanges(dirty, push), useUnsavedChanges(dirty, push)],
      { initialProps: true },
    )
    const go = vi.fn<(href: string) => void>()
    act(() => requestNavigation('/preferences', go))
    expect(result.current.map((form) => form.open)).toEqual([true, false])
    expect(go).not.toHaveBeenCalled()
    act(() => result.current[0]?.handleLeave())
    expect(go).toHaveBeenCalledExactlyOnceWith('/preferences')
    expect(push).not.toHaveBeenCalled()

    act(() => requestNavigation('/preferences', go))
    rerender(false)
    expect(result.current.some((form) => form.open)).toBe(false)
    requestNavigation('/preferences', go)
    expect(go).toHaveBeenCalledTimes(2)
    // A later edit does not bring the old question back.
    rerender(true)
    expect(result.current.some((form) => form.open)).toBe(false)
  })

  it('lets the browser ask before the tab closes, only while there are changes', () => {
    const { rerender } = guard()
    const close = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(close()).toBe(true)
    rerender(false)
    expect(close()).toBe(false)
  })

  it('asks before another way to leave, and keeps the first one', () => {
    const { result } = guard()
    const first = vi.fn<() => void>()
    const second = vi.fn<() => void>()
    act(() => {
      result.current.ask(first)
      result.current.ask(second)
    })
    expect(result.current.open).toBe(true)
    act(() => result.current.handleLeave())
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
    // Nothing is waiting any more.
    act(() => result.current.handleLeave())
    expect(first).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
  })
})
