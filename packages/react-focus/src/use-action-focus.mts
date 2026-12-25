import { useState, type RefObject } from 'react'
import { type RowTarget, useRowFocus } from './use-row-focus.mts'

export interface UseActionFocusOptions {
  /** `data-focus-action` of the button to use when the pressed one is gone or disabled. */
  fallbackAction?: string | undefined
}

export interface UseActionFocusReturn<Container extends HTMLElement> {
  listFocus: RefObject<Container | null>
  /** Runs what a button of a row does, and puts the focus back when it has ended. */
  runAction: (rowId: string, button: string, action: () => Promise<unknown>) => Promise<void>
}

/**
 * Keeps the keyboard focus in a list whose rows have buttons that a request disables or removes.
 * After the request the focus goes to the row if it has `data-focus-return`, else to the pressed
 * button or the `fallbackAction` button, else to another enabled button of the row. When the row is
 * gone, it goes to the next row.
 *
 * Buttons carry `data-focus-action`: the name passed to `runAction`, or `fallbackAction`. A row without
 * buttons needs `data-focus-return` and a `tabIndex` of -1. See `useRowFocus` for the other attributes.
 */
export function useActionFocus<Container extends HTMLElement = HTMLDivElement>({
  fallbackAction,
}: UseActionFocusOptions = {}): UseActionFocusReturn<Container> {
  const [acting, setActing] = useState<RowTarget | null>(null)
  const listFocus = useRowFocus<Container>({ editingId: null, confirmingId: null, acting })

  async function runAction(rowId: string, button: string, action: () => Promise<unknown>) {
    const pressed = {
      rowId,
      selector: [button, fallbackAction]
        .filter((name) => name !== undefined)
        .map(actionSelector)
        .join(', '),
    }
    setActing(pressed)
    try {
      await action()
    } finally {
      // A button pressed in another row meanwhile now decides where the focus goes.
      setActing((current) => (current === pressed ? null : current))
    }
  }

  return { listFocus, runAction }
}

function actionSelector(name: string): string {
  return `[data-focus-action="${name.replaceAll(/["\\]/g, '\\$&')}"]:not(:disabled)`
}
