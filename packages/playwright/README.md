# @vouchington/playwright

Test-only Playwright helpers. Install it as a dev dependency with its required peer,
`@playwright/test`. Runtime packages must not import it.

## Browser tests

```ts
import { createBrowserTest, expect } from '@vouchington/playwright'

const test = createBrowserTest()

test('opens the inbox', async ({ page }) => {
  await page.goto('/inbox')
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible()
})
```

`createBrowserTest` and `withMonitoredPage` record console errors, web errors, dialogs, page crashes,
and failed requests, and fail the test when one is not allowlisted. They also block Google Tag
Manager, Google Analytics, and DoubleClick.

- `rules` replaces the default block rules. Spread `BLOCKED_EXTERNAL_NETWORK_RULES` to extend them.
  When two rules match a URL, the later one wins.
- `allowlist` and `warningPattern` set which issues count. The default pattern records React
  hydration and render warnings.
- Every browser dialog is dismissed, including allowlisted ones, so a test cannot accept a
  `confirm()` or answer a `prompt()` while the monitor is installed.
- `assertTimeout` lets a caller that owns a timeout cap check the effective timeout.

`createBrowserErrorsFixture`, `withMonitoredPage`, and `BrowserIssueMonitor` accept the narrow
`MonitoredTestInfo` type. A real Playwright `TestInfo` is assignable to it.

## Page helpers

- Navigation and loading: `navigateTo`, `retryOnConnectionLost`, `waitForBelowFoldHydration`,
  `scrollToLoadMore` (sentinel test id defaults to `infinite-scroll-sentinel`)
- `scrollToLoadMore` wheels until the sentinel is in view, and stops if it was in view between two
  looks, so a next page that loads at once does not make it load more.
- Browser state: `resetAnonymousBrowserStateBeforeNavigation`, `clearCookiesPreservingLocalStorage`,
  `removeLocalStorageKeys`, `removeLocalStorageKeysBeforeNavigation`
- Sign-in: `setupVirtualAuthenticator`, `generateTotpCode` (RFC 6238), `installTurnstileStub`
- Assertions: `requireTestValue`, `assertNoHorizontalScroll`, `installImageResponseGuard`
- Fixtures: `randomSuffix`, `TEST_PNG`, `DESKTOP_VIEWPORT`, `MOBILE_VIEWPORTS`
- `openRadixDropdown` opens a Radix dropdown.
- `storybookBundleHasStory` returns `false` when a readable index lacks the story, and throws
  `StorybookIndexAccessError` when the index cannot be fetched. `indexPath` defaults to
  `/storybook/index.json`.

## Page checks

- `expectStableLayout(page, testInfo, { threshold })` fails when the layout shifts by `threshold`
  (default 0.01) or more, not counting shifts after user input. It attaches the shifts to the test,
  and throws in a browser that does not report them; Chromium does.
- `monitorUiErrors(context, options)` records error toasts, error pages, and 5xx responses from the
  app, including a toast that is gone before the test ends. Call it before the first navigation and
  read `failures()` at the end:

  ```ts
  const monitor = await monitorUiErrors(context, {
    errorPageSelector: '[data-testid="error-page"]',
    allowErrorToasts: 'this test submits an invalid form',
  })
  // ...
  expect(monitor.failures()).toEqual([])
  ```

  `errorToastSelector` defaults to sonner's error toast, and `isAppUrl` to loopback hosts.

- `PageLoadApiRequests` finds API requests that one page load sends more than once. Call its
  `commit(url)` with the main frame's URL on each `framenavigated` event. A history update
  on the old page to the URL that is loading, as during a reload, counts as the new page's start.
  `recordApiRequest` and `findDuplicateApiRequests` are the parts it is built from.

## Test lifecycle

`TestLifecycleReporter` prints a `begin` and an `end` JSON line per test attempt with the marker
`playwright-test-lifecycle`.
Set `failOnSkippedTests` to fail the run on a skipped test; it never reads `process.env.CI`.

## Config

`@vouchington/playwright/config` is for `playwright.config` files.

```ts
import { createPlaywrightConfig } from '@vouchington/playwright/config'

export default createPlaywrightConfig({
  testDir: './tests',
  baseURL: 'http://localhost:3000',
})
```

`createPlaywrightTimeoutGuard({ maxTimeoutMs, fixtureName, banOverrides })` caps test timeouts
(default 30,000 ms) and returns:

- `guardTestTimeouts(test)`: rejects `slow` calls and any timeout above the cap. Pass Playwright's
  own `test`: fixtures inherited from an earlier `extend` cannot be listed, so they are not checked.
- `validateConfigTimeouts`: checks a config object.
- `assertResolvedTimeouts`: checks the resolved config in global setup.
- `protectHookTimeouts`: checks `beforeAll` and `afterAll`.

`banOverrides: true` rejects `setTimeout` and `describe.configure({ timeout })` calls, whatever their
value. Only `info.setTimeout(info.project.timeout)` is still allowed. `runnablePlaywrightTest` removes the whole-test skip methods from the public types.
