type Ask = (destination: { key: string }) => void
type Traversal = { key: string; destination?: string }

export interface HistoryGuardOptions {
  /** Receives a failed traversal, such as one to an entry that no longer exists. */
  onError: (error: unknown) => void
}

const guards = new Set<Ask>()
let report: HistoryGuardOptions['onError'] | null = null

// A traversal changes the current entry before popstate. Remember the exact
// entry we left, including when multiple entries have the same address.
let form: NavigationHistoryEntry | null = null
let pending: Traversal | null = null

function remember(event: NavigationCurrentEntryChangeEvent) {
  // A replaceState between traversal and popstate keeps the same key.
  // Don't adopt an intermediate entry while returning to the form.
  const current = window.navigation.currentEntry
  if (event.navigationType === 'push' || current?.key === form?.key) form = current
}

function traverse(request: Traversal) {
  pending = request
  const { committed, finished } = window.navigation.traverseTo(request.key)
  // Both promises can reject with the same error. A superseded traversal
  // may settle after the next one has already started.
  const reported = new Set<unknown>()
  function failed(error: unknown) {
    if (pending === request) pending = null
    if (error instanceof DOMException && error.name === 'AbortError') return
    if (reported.has(error)) return
    reported.add(error)
    report?.(error)
  }
  // The DOM types allow either to be missing.
  Promise.resolve(committed).catch(failed)
  Promise.resolve(finished).catch(failed)
}

function interceptHistory(event: PopStateEvent) {
  if (!guards.size) return
  const target = window.navigation.currentEntry
  if (!form?.url || !target?.url) return
  if (target.key === pending?.key) {
    const { destination } = pending
    pending = null
    if (destination === undefined) {
      // A form can stay mounted across the traversal it allowed, with its changes.
      form = target
      return
    }
    event.stopImmediatePropagation()
    const [ask] = guards
    ask?.({ key: destination })
    return
  }
  const origin = new URL(form.url)
  const next = new URL(target.url)
  if (!pending && origin.pathname === next.pathname && origin.search === next.search) {
    form = target
    return
  }

  // Keep both this traversal and the return trip out of the router so
  // the editor stays mounted throughout. The last requested entry wins.
  event.stopImmediatePropagation()
  traverse({ key: form.key, destination: target.key })
}

/**
 * Lets `useUnsavedChanges` hold back and forward traversals. Call it once in the browser, before the
 * router adds its own `popstate` listener: browsers run listeners on `window` in the order they were
 * added. Returns a function that removes it.
 */
export function installHistoryGuard({ onError }: HistoryGuardOptions): () => void {
  report = onError
  window.addEventListener('popstate', interceptHistory, true)
  return () => {
    report = null
    window.removeEventListener('popstate', interceptHistory, true)
  }
}

export function leaveForEntry(key: string): void {
  traverse({ key })
}

/**
 * Goes back without asking, for a Cancel button that discards the edit. `back` is the router's own
 * Back, used when no form is guarded.
 */
export function discardChangesAndGoBack(back: () => void): void {
  // Only bypass the guard for the previous entry, so a no-op Back cannot
  // exempt a later traversal.
  const current = report && guards.size ? window.navigation.currentEntry : null
  const previous = current && window.navigation.entries()[current.index - 1]
  if (previous) leaveForEntry(previous.key)
  else back()
}

/** Asks before a traversal leaves the current entry. Does nothing without the Navigation API. */
export function guardHistory(ask: Ask): () => void {
  if (!('navigation' in window)) return () => undefined
  const browser = window.navigation
  guards.add(ask)
  if (guards.size === 1) {
    form = browser.currentEntry
    browser.addEventListener('currententrychange', remember)
  }
  return () => {
    guards.delete(ask)
    if (guards.size) return
    browser.removeEventListener('currententrychange', remember)
    form = null
    pending = null
  }
}
