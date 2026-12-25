import { useEffect, useRef, type RefObject } from 'react'
import {
  BUTTON,
  CONFIRM,
  FIELD,
  findRows,
  findTarget,
  getRowId,
  followOutsideButton,
  isOutsideButton,
} from './row-focus-target.mts'

export interface RowTarget {
  rowId: string
  /** CSS selector, inside the row, of the element to return to, or several in order of preference. */
  selector: string | readonly string[]
}

export interface UseRowFocusOptions {
  /** The row that shows its edit form. */
  editingId: string | null
  /** The row that asks to confirm a removal. */
  confirmingId: string | null
  /**
   * A request that disables the pressed button, or a form that a button opened outside its row, and
   * the button to return to when it ends.
   */
  acting?: RowTarget | null | undefined
}

/**
 * Keeps the keyboard focus in a list whose rows switch between a summary and an edit form. The
 * switch removes the focused button, and the browser then drops the focus to the page body.
 *
 * Rows carry `data-focus-row={id}`. After a removal the focus goes to the next row, or else the
 * previous one. `data-focus-fallback` marks the element to use when no row is left, and
 * `data-focus-confirm` what a confirmation opens on: its button, or its field. `data-focus-return`
 * marks the button of a row to return to, for rows whose first button does something at once, such as
 * moving the row. On the row itself, with a `tabIndex` of -1, the focus always goes to the row and
 * never to one of its buttons, for rows where every button does something at once.
 *
 * A button outside the rows, such as Load more or Retry, can disappear once it has done its work. The
 * focus then goes to the first new row, else the last row, or else to the fallback. A press anywhere
 * else means the person has moved on, and leaves the focus alone.
 */
export function useRowFocus<Container extends HTMLElement = HTMLDivElement>({
  editingId,
  confirmingId,
  acting = null,
}: UseRowFocusOptions): RefObject<Container | null> {
  const container = useRef<Container>(null)
  const previous = useRef<UseRowFocusOptions>({ editingId, confirmingId, acting })
  const order = useRef<string[]>([])
  const wanted = useRef<RowTarget | null>(null)
  const outside = useRef<Element | null>(null)

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const button = event.target instanceof Element ? event.target.closest('button') : null
      outside.current = button && isOutsideButton(container.current, button) ? button : null
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  // Runs after every render, because the row's buttons are disabled until its request has settled.
  useEffect(() => {
    const move = findMove(previous.current, { editingId, confirmingId, acting })
    previous.current = { editingId, confirmingId, acting }
    if (move) wanted.current = move
    if (!container.current) return
    const rowsBefore = order.current
    const elements = findRows(container.current)
    const rows = elements.map(getRowId)
    order.current = rows
    if (!wanted.current) {
      outside.current = followOutsideButton(container.current, outside.current, rowsBefore)
    }
    // The row can go before its request has ended, and `rowsBefore` knows its place only now.
    if (acting && rowsBefore.includes(acting.rowId) && !rows.includes(acting.rowId))
      wanted.current = acting
    if (!wanted.current) return
    if (!rows.includes(wanted.current.rowId)) {
      const gone = wanted.current.rowId
      // When the only loaded row went, the next page brings rows that nothing was next to.
      const wasLast = rowsBefore.every((id) => id === gone)
      const neighbor = wasLast ? rows[0] : findNeighbor(gone, rowsBefore, rows)
      if (neighbor) wanted.current = { rowId: neighbor, selector: BUTTON }
    }
    const { rowId, selector } = wanted.current
    const focused = document.activeElement
    const row = elements[rows.indexOf(rowId)]
    // An edit button that stays on the page keeps the focus, so it has to move to the field.
    const pressed = selector === FIELD && !!focused?.matches('button') && !!row?.contains(focused)
    const lost = !focused || focused === document.body || pressed
    const target = row
      ? findTarget(row, selector)
      : container.current.querySelector<HTMLElement>('[data-focus-fallback]:not(:disabled)')
    if (lost && !target) return
    wanted.current = null
    if (lost) target?.focus()
  })

  return container
}

/** Where the focus belongs after the rows changed from one state to the next. */
function findMove(before: UseRowFocusOptions, now: UseRowFocusOptions): RowTarget | null {
  if (now.editingId && now.editingId !== before.editingId) {
    return { rowId: now.editingId, selector: FIELD }
  }
  if (!now.editingId && before.editingId) return { rowId: before.editingId, selector: BUTTON }
  if (now.confirmingId && now.confirmingId !== before.confirmingId) {
    return { rowId: now.confirmingId, selector: CONFIRM }
  }
  if (!now.confirmingId && before.confirmingId) {
    return { rowId: before.confirmingId, selector: BUTTON }
  }
  return now.acting ? null : (before.acting ?? null)
}

/** The nearest remaining row: the one after the removed row, or else the one before it. */
function findNeighbor(removedId: string, before: string[], remaining: string[]) {
  const index = before.indexOf(removedId)
  if (index === -1) return undefined
  const stays = (id: string) => remaining.includes(id)
  return before.slice(index + 1).find(stays) ?? before.slice(0, index).findLast(stays)
}
