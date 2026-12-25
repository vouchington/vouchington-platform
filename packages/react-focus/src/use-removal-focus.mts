import type { RefObject } from 'react'
import { useRowFocus } from './use-row-focus.mts'

/**
 * Keeps the keyboard focus in a list whose rows go away after a request. `actingOn` is the id of the
 * row whose request is running. See `useRowFocus` for the attributes that the list needs.
 */
export function useRemovalFocus<Container extends HTMLElement = HTMLDivElement>(
  actingOn: string | null,
): RefObject<Container | null> {
  return useRowFocus<Container>({
    editingId: null,
    confirmingId: null,
    acting: actingOn ? { rowId: actingOn, selector: 'button:not(:disabled)' } : null,
  })
}
