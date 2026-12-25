// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { createElement as h, type ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { useRowFocus } from './index.mts'

interface PageProps {
  rows: string[]
  /** Rows without a button take the focus themselves. */
  plain?: boolean
  end?: ReactNode
}

function Page({ rows, plain, end }: PageProps) {
  const ref = useRowFocus({ editingId: null, confirmingId: null })
  const elements = rows.map((id) =>
    h(
      'div',
      { key: id, id: `row-${id}`, 'data-focus-row': id, tabIndex: -1 },
      !plain && h('button', { id }),
    ),
  )
  return h('div', null, h('p', { id: 'text' }), h('div', { ref }, elements, end))
}

const loadMore = h('button', { id: 'more' })
const get = (id: string) => document.getElementById(id) as HTMLElement
const focused = () => document.activeElement?.id || document.activeElement?.tagName

/** Presses Load more, which loses the focus while it loads, then shows the last page. */
function load(before: PageProps, after: PageProps, whileLoading: () => void = () => {}) {
  const loading = h(Page, { ...before, end: loadMore })
  const view = render(loading)
  fireEvent.pointerDown(get('more'))
  get('more').focus()
  view.rerender(h(Page, { ...before, end: loadMore }))
  get('more').blur()
  view.rerender(h(Page, { ...before, end: loadMore }))
  whileLoading()
  view.rerender(h(Page, after))
}

describe('focus after a button outside the rows disappears', () => {
  afterEach(cleanup)

  const fallback = h('p', { id: 'fallback', 'data-focus-fallback': true, tabIndex: -1 })

  it.each<[string, PageProps, PageProps, string]>([
    ['the first new row', { rows: ['a'] }, { rows: ['a', 'b', 'c'] }, 'b'],
    ['the last row when none is new', { rows: ['a', 'b'] }, { rows: ['a', 'b'] }, 'b'],
    ['a row without buttons', { rows: [], plain: true }, { rows: ['a'], plain: true }, 'row-a'],
    ['the fallback without rows', { rows: [] }, { rows: [], end: fallback }, 'fallback'],
    ['nothing without a target', { rows: [] }, { rows: [] }, 'BODY'],
  ])('moves to %s', (_, before, after, expected) => {
    load(before, after)
    expect(focused()).toBe(expected)
  })

  it('follows a button that was reached with the keyboard', () => {
    const view = render(h(Page, { rows: ['a'], end: loadMore }))
    get('more').focus()
    view.rerender(h(Page, { rows: ['a'], end: loadMore }))
    view.rerender(h(Page, { rows: ['a', 'b'] }))
    expect(focused()).toBe('b')
  })

  it('prefers a row to an end of the list that focuses itself', () => {
    const end = h('p', {
      id: 'end',
      'data-focus-list-end': true,
      tabIndex: -1,
      ref: (element: HTMLElement | null) => element?.focus(),
    })
    load({ rows: ['a'] }, { rows: ['a', 'b'], end })
    expect(focused()).toBe('b')
  })

  it.each<[string, () => void, string]>([
    ['a press on plain text', () => fireEvent.pointerDown(get('text')), 'BODY'],
    ['a press on the document', () => fireEvent.pointerDown(document), 'BODY'],
    ['a press in a row', () => fireEvent.pointerDown(get('a')), 'BODY'],
    ['a move to a row', () => get('a').focus(), 'a'],
  ])('leaves the focus alone after %s', (_, moveOn, expected) => {
    load({ rows: ['a'] }, { rows: ['a', 'b'] }, moveOn)
    expect(focused()).toBe(expected)
  })
})
