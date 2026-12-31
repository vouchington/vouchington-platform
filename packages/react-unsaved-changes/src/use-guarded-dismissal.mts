import { useRef, type FocusEvent, type RefObject } from 'react'

/** What a form with unsaved changes gives the dialog around it. */
export interface Dismissal {
  /** `field` is the text field that last had the focus, to return to when the person stays. */
  ask: (leave: () => void, field: HTMLElement | null) => void
}

const NOT_TEXT = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

type InteractOutsideEvent = CustomEvent<{ originalEvent: Event }>

export interface UseGuardedDismissalReturn {
  /** The form sets this while it has unsaved changes, and clears it otherwise. */
  guard: RefObject<Dismissal | null>
  /** Runs `leave`, or asks first. */
  request: (leave: () => void) => void
  handleOpenChange: (open: boolean) => void
  handleFocusCapture: (event: FocusEvent) => void
  handleInteractOutside: (event: InteractOutsideEvent) => void
  handleSelectDialogOutside: (event: InteractOutsideEvent) => void
}

/**
 * Asks before a Radix dialog or popover closes over unsaved changes. Pass the handlers to the root
 * and its content. Cancel and a successful save call `change` directly.
 */
export function useGuardedDismissal(change: (open: boolean) => void): UseGuardedDismissalReturn {
  // The form owns dirty state, even when the parent controls dismissal.
  const guard = useRef<Dismissal | null>(null)
  const field = useRef<HTMLElement | null>(null)

  function request(leave: () => void) {
    const active = guard.current
    if (active) active.ask(leave, field.current)
    else leave()
  }

  function handleOpenChange(open: boolean) {
    if (open) change(true)
    else request(() => change(false))
  }

  // Radix normally dismisses a non-modal popover and lets the pointer take
  // focus outside. Keep both the panel and its focus until the answer.
  function handleInteractOutside(event: InteractOutsideEvent) {
    if (!guard.current) return
    event.preventDefault()
    event.detail.originalEvent.preventDefault()
    handleOpenChange(false)
  }

  return {
    guard,
    request,
    handleOpenChange,
    handleFocusCapture({ target }) {
      if (
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement && !NOT_TEXT.has(target.type))
      )
        field.current = target
    },
    handleInteractOutside,
    // Stays open on an outside press even without changes. The options of a
    // Radix Select live in a portal outside the dialog, so pressing one never asks.
    handleSelectDialogOutside(event) {
      event.preventDefault()
      if (event.target instanceof Element && !event.target.closest('[role="listbox"]'))
        handleInteractOutside(event)
    },
  }
}
