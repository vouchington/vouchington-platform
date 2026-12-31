import { useLayoutEffect, useState } from 'react'

import { guardHistory, leaveForEntry } from './history-guard.mts'

type Destination = string | { key: string } | { leave: () => void }

export interface UseUnsavedChangesReturn {
  /** Whether to show the question. */
  open: boolean
  /** Shows the question for something other than navigation, such as closing a dialog. */
  ask: (leave: () => void) => void
  /** Keeps editing. */
  cancel: () => void
  /** Goes where the person was going, and loses the changes. */
  handleLeave: () => void
}

const guards = new Set<(destination: Destination) => void>()

/**
 * Navigates with `push`, or asks first when a form has unsaved changes. Use it for navigation without
 * a link, such as a keyboard shortcut or a command menu.
 */
export function requestNavigation(href: string, push: (href: string) => void): void {
  // Two guarded forms on one page ask once.
  const [ask] = guards
  if (ask) ask({ leave: () => push(href) })
  else push(href)
}

/** The address of a plain click on a link that leaves this page within the site. */
function linkDestination(event: MouseEvent): string | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    !(event.target instanceof Element)
  )
    return null
  const link = event.target.closest('a[href]')
  if (
    !(link instanceof HTMLAnchorElement) ||
    link.hasAttribute('download') ||
    // A form's own Cancel link: leaving without the text is what the person asked for.
    link.hasAttribute('data-discards-changes') ||
    (link.target && link.target !== '_self') ||
    link.origin !== window.location.origin ||
    (link.pathname === window.location.pathname && link.search === window.location.search)
  )
    return null
  return link.pathname + link.search + link.hash
}

/**
 * While `dirty`, holds every way to leave the page and opens a question instead: a link, a
 * `requestNavigation` call, and Back or Forward after `installHistoryGuard`. Closing or reloading the
 * tab shows the browser's own question. `push` is the router's navigation, for links.
 */
export function useUnsavedChanges(
  dirty: boolean,
  push: (href: string) => void,
): UseUnsavedChangesReturn {
  const [destination, setDestination] = useState<Destination | null>(null)

  // A failed send can restore a draft before passive effects run. Guard it before paint.
  useLayoutEffect(() => {
    if (!dirty) return

    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
    }

    // Capture before the router's link handles the click, including links outside the form.
    function intercept(event: MouseEvent) {
      const href = linkDestination(event)
      if (href === null) return
      event.preventDefault()
      setDestination(href)
    }

    const unguard = guardHistory(setDestination)
    guards.add(setDestination)
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', intercept, true)
    return () => {
      unguard()
      guards.delete(setDestination)
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', intercept, true)
    }
  }, [dirty])

  if (!dirty && destination !== null) setDestination(null)

  return {
    open: dirty && destination !== null,
    ask: (leave) => setDestination((current) => current ?? { leave }),
    cancel: () => setDestination(null),
    handleLeave() {
      if (typeof destination === 'string') push(destination)
      else if (destination && 'leave' in destination) destination.leave()
      else if (destination) leaveForEntry(destination.key)
      setDestination(null)
    },
  }
}
