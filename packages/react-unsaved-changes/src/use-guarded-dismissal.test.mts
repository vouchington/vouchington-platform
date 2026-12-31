// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useGuardedDismissal, type Dismissal } from './index.mts'

function open({ dirty }: { dirty: boolean }) {
  const change = vi.fn<(open: boolean) => void>()
  const ask = vi.fn<Dismissal['ask']>()
  const { result } = renderHook(() => useGuardedDismissal(change))
  if (dirty) result.current.guard.current = { ask }
  return { change, ask, dismiss: result.current }
}

function pressOutside(target: Element | Document, handle: (event: never) => void) {
  const originalEvent = new Event('pointerdown', { cancelable: true })
  const event = new CustomEvent('outside', { cancelable: true, detail: { originalEvent } })
  target.addEventListener('outside', (outside) => handle(outside as never), { once: true })
  target.dispatchEvent(event)
  return { event, originalEvent }
}

describe('useGuardedDismissal', () => {
  afterEach(cleanup)

  it('opens and closes directly without changes', () => {
    const { change, dismiss } = open({ dirty: false })
    dismiss.handleOpenChange(true)
    dismiss.handleOpenChange(false)
    expect(change.mock.calls).toEqual([[true], [false]])
    const { event } = pressOutside(document.body, dismiss.handleInteractOutside)
    expect(event.defaultPrevented).toBe(false)
  })

  it('asks before closing over changes, with the last text field that had the focus', () => {
    const { change, ask, dismiss } = open({ dirty: true })
    const { container } = render(
      h(
        'div',
        { onFocusCapture: dismiss.handleFocusCapture },
        h('textarea'),
        h('input'),
        h('input', { type: 'checkbox' }),
        h('button'),
      ),
    )
    const [textarea, input, checkbox, button] =
      container.querySelectorAll('textarea, input, button')
    fireEvent.focus(textarea as Element)
    dismiss.handleOpenChange(false)
    expect(ask).toHaveBeenLastCalledWith(expect.any(Function), textarea)

    fireEvent.focus(input as Element)
    fireEvent.focus(checkbox as Element)
    fireEvent.focus(button as Element)
    dismiss.handleOpenChange(false)
    expect(ask).toHaveBeenLastCalledWith(expect.any(Function), input)

    expect(change).not.toHaveBeenCalled()
    ask.mock.lastCall?.[0]()
    expect(change).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('keeps a popover and its focus on an outside press until the answer', () => {
    const { ask, dismiss } = open({ dirty: true })
    const { event, originalEvent } = pressOutside(document.body, dismiss.handleInteractOutside)
    expect(event.defaultPrevented).toBe(true)
    expect(originalEvent.defaultPrevented).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('keeps a select dialog open on every outside press, and asks only over changes', () => {
    const clean = open({ dirty: false })
    const press = pressOutside(document.body, clean.dismiss.handleSelectDialogOutside)
    expect(press.event.defaultPrevented).toBe(true)
    expect(clean.change).not.toHaveBeenCalled()

    const { ask, dismiss } = open({ dirty: true })
    const { container } = render(h('div', { role: 'listbox' }, h('div', { role: 'option' })))
    const option = container.querySelector('[role="option"]') as Element
    pressOutside(option, dismiss.handleSelectDialogOutside)
    pressOutside(document, dismiss.handleSelectDialogOutside)
    expect(ask).not.toHaveBeenCalled()
    pressOutside(document.body, dismiss.handleSelectDialogOutside)
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
