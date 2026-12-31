# @vouchington/react-unsaved-changes

React 19 hooks that ask before unsaved form changes are lost. React is a required peer. There is no
router and no dialog in the package: pass your router's `push`, and render the question yourself. These
modules do not emit a `'use client'` directive: import them from a client component.

| Way to leave                              | Needs                                                      |
| ----------------------------------------- | ---------------------------------------------------------- |
| A link anywhere on the page               | `useUnsavedChanges`                                        |
| Closing or reloading the tab              | `useUnsavedChanges`; the browser words this question       |
| A keyboard shortcut or a command menu     | Navigate with `requestNavigation`                          |
| Back and Forward                          | `installHistoryGuard`, in browsers with the Navigation API |
| Dismissing the dialog that holds the form | `useGuardedDismissal`                                      |

## Ask on a page

```tsx
import { useUnsavedChanges } from '@vouchington/react-unsaved-changes'

const router = useRouter()
const guard = useUnsavedChanges(isDirty, router.push)

return (
  <AlertDialog open={guard.open} onOpenChange={(open) => !open && guard.cancel()}>
    …<button onClick={guard.handleLeave}>Leave</button>
  </AlertDialog>
)
```

- `push` receives the path, query and hash of the link's address. A router that adds a base path has to
  remove it from that value first.
- A link with `data-discards-changes` leaves without asking. Put it on the form's own Cancel link, and on a
  link whose click handler opens something instead of navigating.
- A link that opens a new tab, downloads a file, or only changes the hash does not ask. A link to another
  site gets the browser's question.
- When two forms on a page have changes, one of them asks.

`requestNavigation(href, push)` calls `push(href)`, or asks first when a form has changes and calls it on
Leave.

## Back and Forward

```ts
import { installHistoryGuard } from '@vouchington/react-unsaved-changes'

installHistoryGuard({ onError: captureException })
```

Call it once in the browser, before the router starts. Browsers run `popstate` listeners on `window` in
the order they were added, and the guard has to run first. In Next.js that is `instrumentation-client.ts`.

A page cannot cancel a `popstate`. The guard returns to the form's history entry, asks, and goes to the
chosen entry when the person leaves. The router sees neither step until then, so the form stays mounted.
`onError` receives a traversal that failed, but not one that a newer navigation interrupted.

`discardChangesAndGoBack(back)` goes back without asking, for a Cancel button. It calls `back` when no form
has changes.

## Ask in a dialog

The dialog calls `useGuardedDismissal`, and the form inside sets its `guard` while it has changes:

```tsx
const dismiss = useGuardedDismissal(setOpen)

return (
  <Dialog open={open} onOpenChange={dismiss.handleOpenChange}>
    <DialogContent onFocusCapture={dismiss.handleFocusCapture}>
      <Form dismissal={dismiss.guard} />
    </DialogContent>
  </Dialog>
)
```

```tsx
// In the form, rendered only while it has changes
const guard = useUnsavedChanges(true, router.push)
useImperativeHandle(dismissal, () => ({
  ask(leave, field) {
    fieldToRestore.current = field
    guard.ask(leave)
  },
}))
```

- Cancel and a successful save call `setOpen(false)` directly, so they never ask.
- `handleInteractOutside` is for a non-modal popover: an outside press keeps it open until the answer.
- `handleSelectDialogOutside` is for a dialog that stays open on an outside press even without changes. It
  ignores a press on the options of a Radix Select.
- `request(leave)` guards another way to close, such as a Back button inside the dialog.
