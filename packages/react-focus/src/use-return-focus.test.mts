// @vitest-environment jsdom
import { cleanup, render, renderHook } from '@testing-library/react'
import { createElement as h, type ComponentProps, type FocusEventHandler } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useReturnFocus, type UseReturnFocusOptions } from './index.mts'

const autoFocusEvent = () => new Event('autofocus', { cancelable: true })

function openFrom(options?: UseReturnFocusOptions) {
  render(h('div', null, h('button', { id: 'opener' }), h('button', { id: 'other' })))
  const opener = document.getElementById('opener') as HTMLElement
  const other = document.getElementById('other') as HTMLElement
  opener.focus()
  const { result } = renderHook(() => useReturnFocus(options))
  return { opener, other, handlers: result.current }
}

describe('useReturnFocus', () => {
  afterEach(cleanup)

  it('returns the focus to the element that had it, every time the dialog opens', () => {
    const { opener, other, handlers } = openFrom()
    for (const element of [opener, other]) {
      element.focus()
      handlers.onOpenAutoFocus(autoFocusEvent())
      element.blur()
      const close = autoFocusEvent()
      handlers.onCloseAutoFocus(close)
      expect(document.activeElement).toBe(element)
      expect(close.defaultPrevented).toBe(true)
    }
  })

  it('remembers what a field that focuses itself took the focus from', () => {
    const onFocusCapture = vi.fn<() => void>()
    const { opener, handlers } = openFrom({ onFocusCapture })
    const dialog = render(h('div', { onFocusCapture: handlers.onFocusCapture }, h('input')))
    dialog.container.querySelector('input')?.focus()
    expect(onFocusCapture).toHaveBeenCalledOnce()

    // By now the field has the focus, and it must not replace the opener.
    handlers.onOpenAutoFocus(autoFocusEvent())
    handlers.onCloseAutoFocus(autoFocusEvent())
    expect(document.activeElement).toBe(opener)
  })

  it('leaves the focus to a dialog that places it itself', () => {
    const { other, handlers } = openFrom({
      onCloseAutoFocus: (event) => {
        event.preventDefault()
        document.getElementById('other')?.focus()
      },
    })
    handlers.onOpenAutoFocus(autoFocusEvent())
    handlers.onCloseAutoFocus(autoFocusEvent())
    expect(document.activeElement).toBe(other)
  })

  it("accepts and returns the handlers of the content's own element type", () => {
    const seen = vi.fn<(align: string) => void>()
    const onFocusCapture: FocusEventHandler<HTMLDivElement> = (event) =>
      seen(event.currentTarget.align)
    const { result } = renderHook(() => useReturnFocus({ onFocusCapture }))
    const props: ComponentProps<'div'> = { onFocusCapture: result.current.onFocusCapture }
    const dialog = render(h('div', { ...props, align: 'left' }, h('input')))
    dialog.container.querySelector('input')?.focus()
    expect(seen).toHaveBeenCalledExactlyOnceWith('left')
  })

  it('calls the open handler of the dialog', () => {
    const onOpenAutoFocus = vi.fn<(event: Event) => void>()
    const { handlers } = openFrom({ onOpenAutoFocus })
    const open = autoFocusEvent()
    handlers.onOpenAutoFocus(open)
    expect(onOpenAutoFocus).toHaveBeenCalledExactlyOnceWith(open)
  })

  it.each([
    ['nothing had the focus', (opener: HTMLElement) => opener.blur(), () => {}],
    ['the element is gone', () => {}, (opener: HTMLElement) => opener.remove()],
  ])('leaves the event to the dialog when %s', (_, beforeOpen, beforeClose) => {
    const { opener, handlers } = openFrom()
    beforeOpen(opener)
    handlers.onOpenAutoFocus(autoFocusEvent())
    beforeClose(opener)
    const close = autoFocusEvent()
    handlers.onCloseAutoFocus(close)
    expect(close.defaultPrevented).toBe(false)
  })
})
