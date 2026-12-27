const FIELDS = [
  'input:not([type="hidden"])',
  'textarea',
  'select',
  '[role="combobox"]',
  // Component libraries often render these as buttons.
  '[role="radio"]',
  '[role="checkbox"]',
  '[role="switch"]',
]
// Such a control can come with a native input that is hidden from everyone and only submits its value.
export const FIELD = `:is(${FIELDS.join()}):not(:disabled, [aria-hidden="true"], [aria-disabled="true"])`
// Never the button that confirms a removal: one more Enter would remove a row nobody chose.
export const BUTTON = 'button:not(:disabled):not([data-focus-confirm])'
export const CONFIRM = '[data-focus-confirm]'
const RETURN = '[data-focus-return]:not(:disabled)'

/**
 * Remembers the focused button outside the rows. When it is gone and nothing else has the focus, moves
 * the focus to what replaced it. Returns the button to remember.
 */
export function followOutsideButton(
  container: HTMLElement,
  last: Element | null,
  rowsBefore: string[],
) {
  const focused = document.activeElement
  // A list puts the focus on its end when Load more is gone, but the rows know a better place.
  if (focused && focused !== document.body && !focused.matches('[data-focus-list-end]')) {
    return isOutsideButton(container, focused) ? focused : null
  }
  if (!last || last.isConnected) return last
  const rows = findRows(container)
  // Without a new row, the last one is nearest to where the button was.
  const row = rows.find((candidate) => !rowsBefore.includes(getRowId(candidate))) ?? rows.at(-1)
  const target = row
    ? (findTarget(row, BUTTON) ?? row)
    : container.querySelector<HTMLElement>('[data-focus-fallback]:not(:disabled)')
  target?.focus()
  return target ? null : last
}

/** The rows in document order. */
export function findRows(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-focus-row]'))
}

/** The id of an element that `findRows` returned. */
export function getRowId(row: HTMLElement): string {
  return String(row.dataset.focusRow)
}

export function isOutsideButton(container: HTMLElement | null, element: Element) {
  return (
    !!container?.contains(element) &&
    element.matches('button') &&
    !element.closest('[data-focus-row]')
  )
}

/**
 * The element to focus in a row: a marked row itself, else for `BUTTON` the marked button, else the
 * first selector that matches, else any button.
 */
export function findTarget(row: HTMLElement, selector: string | readonly string[]) {
  if (row.matches(RETURN)) return row
  // One at a time: a single query for them all would return the first match on the page.
  const selectors = selector === BUTTON ? [RETURN, BUTTON] : [selector, BUTTON].flat()
  for (const candidate of selectors) {
    const target = row.querySelector<HTMLElement>(candidate)
    if (target) return target
  }
  return null
}
