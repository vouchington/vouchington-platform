// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { createElement as h, type ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { useRowFocus, type UseRowFocusOptions } from './index.mts'

const IDLE: UseRowFocusOptions = { editingId: null, confirmingId: null }

interface ListProps {
  state?: Partial<UseRowFocusOptions>
  rows: Record<string, ReactNode>
  after?: ReactNode
  outside?: ReactNode
  hidden?: boolean
}

function List({ state, rows, after, outside, hidden }: ListProps) {
  const ref = useRowFocus({ ...IDLE, ...state })
  if (hidden) return null
  const elements = Object.entries(rows).map(([id, content]) =>
    h('div', { key: id, 'data-focus-row': id }, content),
  )
  return h('div', null, h('div', { ref }, elements, after), outside)
}

const button = (name: string, props: object = {}) =>
  h('button', { key: name, id: name, ...props }, name)
const get = (id: string) => {
  const element = document.getElementById(id)
  if (!element) throw new Error(`no element ${id}`)
  return element
}
const focused = () => document.activeElement?.id || document.activeElement?.tagName

function show(props: ListProps) {
  const view = render(h(List, props))
  return (next: ListProps) => view.rerender(h(List, next))
}

describe('useRowFocus', () => {
  afterEach(cleanup)

  it('moves to the field of an edited row, and back once its button works again', () => {
    const update = show({ rows: { a: button('edit') } })
    get('edit').focus()
    update({ state: { editingId: 'a' }, rows: { a: h('input', { id: 'field' }) } })
    expect(focused()).toBe('field')

    update({ rows: { a: button('edit', { disabled: true }) } })
    expect(focused()).toBe('BODY')
    update({ rows: { a: button('edit') } })
    expect(focused()).toBe('edit')
  })

  it('moves from an edit button that stays on the page to the field', () => {
    const update = show({ rows: { a: [button('edit')] } })
    get('edit').focus()
    const rows = { a: [h('input', { key: 'field', id: 'field' }), button('edit')] }
    update({ state: { editingId: 'a' }, rows })
    expect(focused()).toBe('field')
  })

  it.each<[string, ReactNode[], string]>([
    [
      'a field that comes after a button and a hidden input',
      [
        button('close'),
        h('input', { key: 'csrf', type: 'hidden' }),
        h('input', { key: 'f', id: 'f' }),
      ],
      'f',
    ],
    ['a select', [button('close'), h('select', { key: 's', id: 's' })], 's'],
    ...['radio', 'checkbox', 'switch'].map((role): [string, ReactNode[], string] => [
      `a ${role} that is a button before a text field`,
      [button('close'), button('toggle', { role }), h('input', { key: 'f', id: 'f' })],
      'toggle',
    ]),
    [
      'a visible field after inputs hidden from assistive technology',
      [
        h('input', { key: 'bubble', type: 'radio', 'aria-hidden': true, tabIndex: -1 }),
        h('select', { key: 'native', 'aria-hidden': true, tabIndex: -1 }),
        h('input', { key: 'f', id: 'f' }),
      ],
      'f',
    ],
    [
      'an enabled field after a switch that is only marked as disabled',
      [
        button('toggle', { role: 'switch', 'aria-disabled': true }),
        h('input', { key: 'f', id: 'f' }),
      ],
      'f',
    ],
    ['a button when there is no field', [button('close'), button('upload')], 'close'],
  ])('opens an edited row on %s', (_, form, expected) => {
    const update = show({ rows: { a: button('edit') } })
    get('edit').focus()
    update({ state: { editingId: 'a' }, rows: { a: form } })
    expect(focused()).toBe(expected)
  })

  it('moves to the confirmation, and back when it is cancelled', () => {
    const update = show({ rows: { a: button('remove') } })
    get('remove').focus()
    const confirm = [button('keep'), button('confirm', { 'data-focus-confirm': true })]
    update({ state: { confirmingId: 'a' }, rows: { a: confirm } })
    expect(focused()).toBe('confirm')
    update({ rows: { a: button('remove') } })
    expect(focused()).toBe('remove')
  })

  it('moves to the next row after a removal, then the previous one, then the fallback', () => {
    const after = h('p', { id: 'fallback', 'data-focus-fallback': true, tabIndex: -1 })
    const rowsOf = (ids: string) =>
      Object.fromEntries(ids.split('').map((id) => [id, button(`button-${id}`)]))
    const update = show({ after, rows: rowsOf('abc') })
    const remove = (id: string, before: string, remaining: string) => {
      update({ after, rows: rowsOf(before), state: { confirmingId: id } })
      get(`button-${id}`).focus()
      update({ after, rows: rowsOf(remaining) })
    }

    remove('b', 'abc', 'ac')
    expect(focused()).toBe('button-c')
    remove('c', 'ac', 'a')
    expect(focused()).toBe('button-a')
    remove('a', 'a', '')
    expect(focused()).toBe('fallback')
  })

  const confirmable = (id: string, open: boolean) =>
    open
      ? [button(`keep-${id}`), button(`confirm-${id}`, { 'data-focus-confirm': true })]
      : button(id)
  const confirming = (...open: string[]): ListProps => ({
    state: { confirmingId: open },
    rows: Object.fromEntries(['a', 'b', 'c'].map((id) => [id, confirmable(id, open.includes(id))])),
  })

  it('returns to the row whose confirmation closed while another stays open', () => {
    const update = show(confirming())
    get('a').focus()
    update(confirming('a'))
    expect(focused()).toBe('confirm-a')
    get('b').focus()
    update(confirming('a', 'b'))
    expect(focused()).toBe('confirm-b')
    get('keep-a').focus()
    update(confirming('b'))
    expect(focused()).toBe('a')
  })

  it('moves to the next row when an open row goes before its id does', () => {
    const update = show(confirming('a', 'c'))
    get('confirm-a').focus()
    const { a: _, ...rows } = confirming('c').rows
    update({ state: { confirmingId: ['a', 'c'] }, rows })
    expect(focused()).toBe('b')
    update({ state: { confirmingId: ['c'] }, rows })
    expect(focused()).toBe('b')
  })

  it('leaves the focus in an open row when another one closes', () => {
    const field = h('input', { id: 'field' })
    const update = show({
      state: { editingId: ['a', 'b'] },
      rows: { a: h('input', { id: 'other' }), b: field },
    })
    get('field').focus()
    update({ state: { editingId: ['b'] }, rows: { a: button('a'), b: field } })
    expect(focused()).toBe('field')
  })

  it('returns to the row whose request ended while another still runs', () => {
    const acting = ['a', 'b'].map((rowId) => ({ rowId, selector: 'button' }))
    const busy = { disabled: true }
    const update = show({
      state: { acting },
      rows: { a: button('a', busy), b: button('b', busy) },
    })
    update({ state: { acting: acting.slice(1) }, rows: { a: button('a'), b: button('b', busy) } })
    expect(focused()).toBe('a')
  })

  it('waits for a busy neighbor, not the fallback, when a request ends after its row went', () => {
    const after = button('fallback', { 'data-focus-fallback': true })
    const acting = ['a', 'b'].map((rowId) => ({ rowId, selector: 'button' }))
    const a = button('a', { disabled: true })
    const update = show({ after, state: { acting }, rows: { a, b: button('b') } })
    update({ after, state: { acting }, rows: { a } })
    update({ after, state: { acting: acting.slice(0, 1) }, rows: { a } })
    expect(focused()).toBe('BODY')
    update({ after, rows: { a: button('a') } })
    expect(focused()).toBe('a')
  })

  it('waits for the next page when the only loaded row went', () => {
    const state = { acting: { rowId: 'a', selector: 'button' } }
    const update = show({ state, rows: { a: button('a') } })
    get('a').focus()
    update({ state, rows: {} })
    expect(focused()).toBe('BODY')
    update({ state, rows: { b: button('b'), c: button('c') } })
    expect(focused()).toBe('b')
  })

  it('leaves the focus where the person moved it during a request', () => {
    const outside = button('elsewhere')
    const acting = { rowId: 'a', selector: '#save' }
    const update = show({ outside, state: { acting }, rows: { a: button('save') } })
    get('elsewhere').focus()
    update({ outside, rows: { a: button('save') } })
    expect(focused()).toBe('elsewhere')
  })

  it.each([
    ['the pressed button', button('up'), 'up'],
    ['another button when that one is disabled', button('up', { disabled: true }), 'edit'],
  ])('returns to %s after a request', (_, up, expected) => {
    const acting = { rowId: 'a', selector: '#up:not(:disabled)' }
    const update = show({ state: { acting }, rows: { a: [button('edit'), button('up')] } })
    update({ rows: { a: [button('edit'), up] } })
    expect(focused()).toBe(expected)
  })

  it('returns to the marked button of a row', () => {
    const update = show({ state: { editingId: 'a' }, rows: { a: null } })
    update({ rows: { a: [button('move'), button('marked', { 'data-focus-return': true })] } })
    expect(focused()).toBe('marked')
  })

  it('returns to a marked row itself, not to its buttons', () => {
    function Marked({ acting }: { acting: boolean }) {
      const target = acting ? { rowId: 'a', selector: 'button' } : null
      const ref = useRowFocus({ ...IDLE, acting: target })
      const row = { id: 'row', 'data-focus-row': 'a', 'data-focus-return': true, tabIndex: -1 }
      return h('div', { ref }, h('div', row, button('inside')))
    }
    const view = render(h(Marked, { acting: true }))
    view.rerender(h(Marked, { acting: false }))
    expect(focused()).toBe('row')
  })

  it('finds a row whose id would break a CSS selector', () => {
    const id = 'a"]\\'
    const update = show({ state: { editingId: id }, rows: { [id]: null } })
    update({ rows: { [id]: button('edit') } })
    expect(focused()).toBe('edit')
  })

  it('uses the fallback for a row that the list never showed', () => {
    const after = h('p', { id: 'fallback', 'data-focus-fallback': true, tabIndex: -1 })
    const rows = { a: button('a'), b: button('b') }
    const update = show({ after, rows, state: { editingId: 'filtered-out' } })
    update({ after, rows })
    expect(focused()).toBe('fallback')
  })

  it('waits for a fallback that is still disabled', () => {
    const after = (disabled: boolean) => button('add', { 'data-focus-fallback': true, disabled })
    const update = show({ after: after(true), rows: { a: button('a') } })
    get('a').focus()
    update({ after: after(true), rows: { a: button('a') }, state: { confirmingId: 'a' } })
    update({ after: after(true), rows: {} })
    expect(focused()).toBe('BODY')
    update({ after: after(false), rows: {} })
    expect(focused()).toBe('add')
  })

  it('waits for the list to be on the page', () => {
    const state = { editingId: 'a' }
    const update = show({ hidden: true, rows: {} })
    update({ hidden: true, rows: {}, state })
    expect(focused()).toBe('BODY')
    update({ rows: { a: h('input', { id: 'field' }) }, state })
    expect(focused()).toBe('field')
  })
})
