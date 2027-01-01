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

/** Each option takes one row, or a list of every such row with the newest last. */
export interface UseRowFocusOptions {
  /** The row that shows its edit form. */
  editingId: string | readonly string[] | null
  /** The row that asks to confirm a removal. */
  confirmingId: string | readonly string[] | null
  /**
   * A request that disables the pressed button, or a form that a button opened outside its row, and
   * the button to return to when it ends.
   */
  acting?: RowTarget | readonly RowTarget[] | null | undefined
}

interface ActiveRows {
  editing: readonly string[]
  confirming: readonly string[]
  acting: readonly RowTarget[]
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
 *
 * When several rows can be open or busy at once, pass them all. With only the newest one, the focus is
 * lost when another closes.
 */
export function useRowFocus<Container extends HTMLElement = HTMLDivElement>({
  editingId,
  confirmingId,
  acting = null,
}: UseRowFocusOptions): RefObject<Container | null> {
  const container = useRef<Container>(null)
  const now: ActiveRows = {
    editing: toList(editingId),
    confirming: toList(confirmingId),
    acting: toList(acting),
  }
  const previous = useRef(now)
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
    const move = findMove(previous.current, now)
    previous.current = now
    const waiting = wanted.current
    if (move) wanted.current = move
    if (!container.current) return
    const rowsBefore = order.current
    const elements = findRows(container.current)
    const rows = elements.map(getRowId)
    order.current = rows
    if (!wanted.current) {
      outside.current = followOutsideButton(container.current, outside.current, rowsBefore)
    }
    const isKnown = (id: string) => rows.includes(id) || rowsBefore.includes(id)
    // A row that went earlier has no place any more, but the move it caused can still be waiting.
    if (move && waiting && !isKnown(move.rowId)) wanted.current = waiting
    // The row can go before the caller drops its id, and `rowsBefore` knows its place only now.
    const open = [...now.editing, ...now.confirming].map((rowId) => ({ rowId, selector: BUTTON }))
    const removed = [...open, ...now.acting].findLast(
      ({ rowId }) => rowsBefore.includes(rowId) && !rows.includes(rowId),
    )
    if (removed) wanted.current = removed
    if (!wanted.current) return
    if (!rows.includes(wanted.current.rowId)) {
      const gone = wanted.current.rowId
      // When the only loaded row went, the next page brings rows that nothing was next to.
      const wasLast = rowsBefore.every((id) => id === gone)
      // The buttons of a busy row are disabled, so an idle row comes first.
      const idle = rows.filter((id) => !now.acting.some(({ rowId }) => rowId === id))
      const neighbor = wasLast
        ? rows[0]
        : (findNeighbor(gone, rowsBefore, idle) ?? findNeighbor(gone, rowsBefore, rows))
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

function toList<Item extends string | RowTarget>(
  value: Item | readonly Item[] | null,
): readonly Item[] {
  if (!value) return []
  return Array.isArray(value) ? value : [value as Item]
}

/** Where the focus belongs after the rows changed from one state to the next. */
function findMove(before: ActiveRows, now: ActiveRows): RowTarget | null {
  return (
    findSwitch(before.editing, now.editing, FIELD) ??
    findSwitch(before.confirming, now.confirming, CONFIRM) ??
    findEnded(before.acting, now.acting)
  )
}

/** The newest row that opened, or else the newest one that closed. */
function findSwitch(before: readonly string[], now: readonly string[], opensOn: string) {
  const opened = now.findLast((id) => !before.includes(id))
  if (opened) return { rowId: opened, selector: opensOn }
  const closed = before.findLast((id) => !now.includes(id))
  return closed ? { rowId: closed, selector: BUTTON } : null
}

/** The newest request that ended, unless another began: the focus then follows that one. */
function findEnded(before: readonly RowTarget[], now: readonly RowTarget[]): RowTarget | null {
  const isIn = (list: readonly RowTarget[], target: RowTarget) =>
    list.some(({ rowId }) => rowId === target.rowId)
  if (now.some((target) => !isIn(before, target))) return null
  return before.findLast((target) => !isIn(now, target)) ?? null
}

/** The nearest remaining row: the one after the removed row, or else the one before it. */
function findNeighbor(removedId: string, before: string[], remaining: string[]) {
  const index = before.indexOf(removedId)
  if (index === -1) return undefined
  const stays = (id: string) => remaining.includes(id)
  return before.slice(index + 1).find(stays) ?? before.slice(0, index).findLast(stays)
}
