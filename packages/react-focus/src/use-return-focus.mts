import { useRef, type FocusEvent } from 'react'

export interface ReturnFocusHandlers<Content extends HTMLElement = HTMLElement> {
  onOpenAutoFocus: (event: Event) => void
  onCloseAutoFocus: (event: Event) => void
  onFocusCapture: (event: FocusEvent<Content>) => void
}

/** The dialog's own handlers, which run as well. */
export interface UseReturnFocusOptions<Content extends HTMLElement = HTMLElement> {
  onOpenAutoFocus?: ReturnFocusHandlers['onOpenAutoFocus'] | undefined
  onCloseAutoFocus?: ReturnFocusHandlers['onCloseAutoFocus'] | undefined
  onFocusCapture?: ReturnFocusHandlers<Content>['onFocusCapture'] | undefined
}

/**
 * Returns the focus to the element that had it when a dialog opened. Spread the handlers on the
 * content of a Radix dialog. Radix does this only for a dialog with a trigger; one opened by code
 * would leave the focus on the page. An element that is gone by then, such as a menu item, is left to
 * Radix.
 *
 * A dialog can focus its own field in an effect, before Radix looks for one, and Radix then skips
 * `onOpenAutoFocus`. The first focus that enters the dialog still names the element it left.
 */
export function useReturnFocus<Content extends HTMLElement = HTMLElement>({
  onOpenAutoFocus,
  onCloseAutoFocus,
  onFocusCapture,
}: UseReturnFocusOptions<Content> = {}): ReturnFocusHandlers<Content> {
  // Undefined until the dialog takes the focus, and null when nothing had it before.
  const opener = useRef<HTMLElement | null | undefined>(undefined)

  function remember(element: EventTarget | null) {
    if (opener.current !== undefined) return
    opener.current = element instanceof HTMLElement && element !== document.body ? element : null
  }

  return {
    onFocusCapture(event) {
      remember(event.relatedTarget)
      onFocusCapture?.(event)
    },
    onOpenAutoFocus(event) {
      remember(document.activeElement)
      onOpenAutoFocus?.(event)
    },
    onCloseAutoFocus(event) {
      const element = opener.current
      opener.current = undefined
      onCloseAutoFocus?.(event)
      if (event.defaultPrevented || !element?.isConnected) return
      event.preventDefault()
      element.focus({ preventScroll: true })
    },
  }
}
