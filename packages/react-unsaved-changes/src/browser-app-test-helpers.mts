import { createElement as h, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'

import { discardChangesAndGoBack, installHistoryGuard, useUnsavedChanges } from './index.mts'

/** The page that `history-guard.browser.test.mts` opens: a form on `/edit`, and a small router. */
const routes: string[] = []
const listeners = new Set<() => void>()

function route() {
  routes.push(window.location.pathname)
  for (const listener of listeners) listener()
}

function push(href: string) {
  window.history.pushState(null, '', href)
  route()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function Editor() {
  const [text, setText] = useState('')
  const guard = useUnsavedChanges(text !== '', push)
  return h(
    'form',
    null,
    h('input', { 'aria-label': 'Title', value: text, onChange: (e) => setText(e.target.value) }),
    h(
      'button',
      { type: 'button', onClick: () => discardChangesAndGoBack(() => window.history.back()) },
      'Discard',
    ),
    guard.open &&
      h(
        'div',
        { role: 'alertdialog', 'aria-label': 'Leave without saving?' },
        h('button', { type: 'button', onClick: guard.cancel }, 'Stay'),
        h('button', { type: 'button', onClick: guard.handleLeave }, 'Leave'),
      ),
  )
}

function App() {
  // Every address the router rendered, so a step it should not have seen shows up.
  const seen = useSyncExternalStore(subscribe, () => routes.join(' '))
  return h(
    'main',
    null,
    ['/list', '/edit', '/preview'].map((href) =>
      h('button', { key: href, type: 'button', onClick: () => push(href) }, `Open ${href}`),
    ),
    h('output', { 'aria-label': 'Routes' }, seen),
    routes.at(-1) === '/edit' && h(Editor),
  )
}

installHistoryGuard({
  onError(error) {
    throw error
  },
})
window.addEventListener('popstate', route)
routes.push(window.location.pathname)
const root = document.createElement('div')
document.body.append(root)
createRoot(root).render(h(App))
