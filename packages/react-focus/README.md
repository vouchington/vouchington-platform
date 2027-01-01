# @vouchington/react-focus

React 19 hooks that put the keyboard focus somewhere useful when the focused element goes away: a list
row that is removed or switches to an edit form, a button that a request disables, or a dialog that
closes. React is a required peer. These modules do not emit a `'use client'` directive: import them
from a client component.

The list hooks move the focus only when it was lost. They never take it from an element that the person
moved to meanwhile.

## Lists

Put the returned ref on the list, and mark its parts with attributes:

```tsx
import { useRowFocus } from '@vouchington/react-focus'

const list = useRowFocus({ editingId, confirmingId })

return (
  <div ref={list}>
    {cards.map((card) => (
      <div key={card.id} data-focus-row={card.id}>
        …
      </div>
    ))}
    <p data-focus-fallback tabIndex={-1}>
      Add a card
    </p>
  </div>
)
```

| Attribute             | Goes on                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------ |
| `data-focus-row`      | Each row, with its id.                                                                           |
| `data-focus-fallback` | The element to use when no row is left.                                                          |
| `data-focus-confirm`  | What a confirmation opens on: its button, or its field.                                          |
| `data-focus-return`   | The button of a row to return to, or a row that takes the focus itself.                          |
| `data-focus-action`   | A button that `useActionFocus` runs, with its name.                                              |
| `data-focus-list-end` | An end-of-list element that focuses itself when Load more is gone. The hooks prefer a row to it. |

An element that is not a control, such as a paragraph or a row, needs a `tabIndex` of -1 to take the
focus.

- `useRowFocus({ editingId, confirmingId, acting })` follows rows that open an edit form or a
  confirmation. `acting` is a running request: `{ rowId, selector }`, where `selector` finds the button
  to return to, or lists several in order of preference. An edit form opens on its first field, or on a
  button when it has none. A radio, checkbox or switch counts as a field, also when it is a button with
  that `role`; an `aria-hidden` or `aria-disabled` control does not. After a removal the focus goes to
  the next row, else the previous one, else the fallback. It also follows a button outside the rows,
  such as Load more.
- `useRemovalFocus(actingOn)` is for rows that go away after a request. `actingOn` is the id of the row
  whose request is running, or `null`.
- When several rows can be open or busy at once, pass a list instead of one value, the newest last:
  `useRowFocus({ editingId: null, confirmingId: openIds })`, `useRemovalFocus(removingIds)`. When any of
  them closes, a lost focus goes to that row. With only the newest row, it stays lost when an older one
  closes.
- `useActionFocus({ fallbackAction })` returns `{ listFocus, runAction }`.
  `runAction(rowId, button, action)` runs the request, then returns the focus to the button with that
  `data-focus-action`, else to the `fallbackAction` button, else to another enabled button of the row.
  It rejects when `action` does.

## Dialogs

`useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus, onFocusCapture })` returns the same three handlers
for the content of a Radix dialog, and calls yours as well. When the dialog closes, the focus goes back
to the element that had it, also when code opened the dialog. Call `event.preventDefault()` in
`onCloseAutoFocus` to place the focus yourself.
