// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { useActionFocus, useRemovalFocus, type UseActionFocusReturn } from './index.mts'

type RunAction = UseActionFocusReturn<HTMLDivElement>['runAction']

const focused = () => document.activeElement?.id || document.activeElement?.tagName

interface RemovableProps {
  rows: string[]
  actingOn: string | string[] | null
}

function Removable({ rows, actingOn }: RemovableProps) {
  const ref = useRemovalFocus(actingOn)
  const busy = Array.isArray(actingOn) ? actingOn : []
  const elements = rows.map((id) =>
    h(
      'div',
      { key: id, 'data-focus-row': id },
      h('button', { id: `${id}-confirm`, 'data-focus-confirm': true }),
      h('button', { id: `${id}-move`, disabled: busy.includes(id) }),
      h('button', { id, 'data-focus-return': true, disabled: busy.includes(id) }),
    ),
  )
  return h('div', { ref }, elements)
}

describe('useRemovalFocus', () => {
  afterEach(cleanup)

  it('moves to the next row when the request has removed its row', () => {
    const view = render(h(Removable, { rows: ['a', 'b'], actingOn: null }))
    document.getElementById('a')?.focus()
    view.rerender(h(Removable, { rows: ['a', 'b'], actingOn: 'a' }))
    expect(focused()).toBe('a')
    view.rerender(h(Removable, { rows: ['b'], actingOn: null }))
    expect(focused()).toBe('b')
  })

  it('returns to the marked button when the request leaves its row', () => {
    const view = render(h(Removable, { rows: ['a'], actingOn: 'a' }))
    view.rerender(h(Removable, { rows: ['a'], actingOn: null }))
    expect(focused()).toBe('a')
  })

  it('moves to an idle row each time one of several removals ends', () => {
    const view = render(h(Removable, { rows: ['b', 'a', 'c'], actingOn: ['a', 'b'] }))
    view.rerender(h(Removable, { rows: ['a', 'c'], actingOn: ['a'] }))
    expect(focused()).toBe('c')
    view.rerender(h(Removable, { rows: ['a', 'c'], actingOn: ['a', 'c'] }))
    view.rerender(h(Removable, { rows: ['a'], actingOn: ['a'] }))
    expect(focused()).toBe('BODY')
    view.rerender(h(Removable, { rows: ['a'], actingOn: [] }))
    expect(focused()).toBe('a')
  })
})

/** Two rows, `a` and `b`, with the same buttons. */
function showActions(fallbackAction?: string) {
  let latest: RunAction | undefined
  function Actions({ buttons }: { buttons: string[] }) {
    const { listFocus, runAction } = useActionFocus(fallbackAction ? { fallbackAction } : undefined)
    latest = runAction
    const rows = ['a', 'b'].map((row) => {
      const elements = buttons.map((name) =>
        h('button', { key: name, id: `${row}-${name}`, 'data-focus-action': name }),
      )
      return h('div', { key: row, 'data-focus-row': row }, elements)
    })
    return h('div', { ref: listFocus }, rows)
  }
  const view = render(h(Actions, { buttons: ['first', 'say "hi"', 'retry'] }))
  return {
    run(...args: Parameters<RunAction>) {
      if (!latest) throw new Error('not rendered')
      return latest(...args)
    },
    update: (buttons: string[]) => view.rerender(h(Actions, { buttons })),
  }
}

describe('useActionFocus', () => {
  afterEach(cleanup)

  it('returns to the pressed button, also when the action fails', async () => {
    const actions = showActions()
    const failure = new Error('refused')
    const request = Promise.withResolvers<void>()
    let ended: Promise<void> | undefined
    act(() => {
      ended = actions.run('a', 'say "hi"', () => request.promise)
    })
    await act(async () => {
      request.reject(failure)
      await expect(ended).rejects.toBe(failure)
    })
    expect(focused()).toBe('a-say "hi"')
  })

  it.each([
    ['retry', 'a-retry'],
    [undefined, 'a-first'],
  ])('with fallback %s, returns to %s when the pressed button is gone', async (name, expected) => {
    const actions = showActions(name)
    const request = Promise.withResolvers<void>()
    let ended: Promise<void> | undefined
    act(() => {
      ended = actions.run('a', 'say "hi"', () => request.promise)
    })
    actions.update(['first', 'retry'])
    await act(async () => {
      request.resolve()
      await ended
    })
    expect(focused()).toBe(expected)
  })

  it('prefers the pressed button to a fallback that comes first in the row', async () => {
    const actions = showActions('first')
    const request = Promise.withResolvers<void>()
    let ended: Promise<void> | undefined
    act(() => {
      ended = actions.run('a', 'retry', () => request.promise)
    })
    await act(async () => {
      request.resolve()
      await ended
    })
    expect(focused()).toBe('a-retry')
  })

  it('returns to the row pressed last when two actions overlap', async () => {
    const actions = showActions()
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const runs: Promise<void>[] = []
    act(() => void runs.push(actions.run('a', 'retry', () => first.promise)))
    act(() => void runs.push(actions.run('b', 'retry', () => second.promise)))
    await act(async () => {
      first.resolve()
      await runs[0]
    })
    expect(focused()).toBe('BODY')
    await act(async () => {
      second.resolve()
      await runs[1]
    })
    expect(focused()).toBe('b-retry')
  })
})
