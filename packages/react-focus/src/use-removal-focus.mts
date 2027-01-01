import type { RefObject } from 'react'
import { BUTTON } from './row-focus-target.mts'
import { useRowFocus } from './use-row-focus.mts'

/**
 * Keeps the keyboard focus in a list whose rows go away after a request. `actingOn` is the id of the
 * row whose request is running, or a list of every such id with the newest last. See `useRowFocus` for the attributes that the list needs.
 */
export function useRemovalFocus<Container extends HTMLElement = HTMLDivElement>(
  actingOn: string | readonly string[] | null,
): RefObject<Container | null> {
  return useRowFocus<Container>({
    editingId: null,
    confirmingId: null,
    acting: [actingOn || []].flat().map((rowId) => ({ rowId, selector: BUTTON })),
  })
}
