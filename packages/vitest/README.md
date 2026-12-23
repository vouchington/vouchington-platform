# @vouchington/vitest

Test-only Vitest helpers. Install it as a dev dependency with its required peer, `vitest`. Runtime
packages must not import it. There is no root export: import the subpath you need.

## `/diagnostics`

Node-only helpers for setup files and reporters.

- **CI reporters:** `ciReporters()` and `ciOutputFile()` build the Vitest `reporters` and
  `outputFile` options from environment variables. `DEFAULT_CI_REPORTER_ENV_NAMES` lists the names,
  and `envNames` renames them. Pass extra reporters, such as `VitestNoSkipsReporter` or
  `createVitestTeardownOverrunReporter()`, through `extraReporters`.
- **Fork exits:** call `registerForkExitSentinel({ recordDirectory })` once in each fork, and add
  `createVitestWorkerExitDiagnosticsReporter({ recordDirectory })` to the reporters. An abnormal
  worker exit then names the test file that was running, once a setup file reports it: call
  `setCurrentForkExitModule(testPath)` and `setCurrentForkExitProject(projectName)` in `beforeEach`,
  and `setCurrentForkExitModule(null)` in `afterEach`. Use a directory that only this run owns:
  the reporter clears the `<pid>.jsonl` files in it.
- **Fork leaks:** `getForkLeakDetector`, `waitForForkLeakHandshakeSettle`, and
  `formatForkLeakDiagnostics` find resources that grow from one test file to the next.
- **Network:** `installTestNetworkAllowlist` blocks connections to hosts that are not listed.
- **Fake timers:** `checkAndRestoreFakeTimers` restores real timers and reports a test that left fake
  ones installed.
- **Node diagnostic reports:** `readDiagnosticReportSummaries` returns a bounded set of fields and
  never prints raw native frames.

```ts
import { VitestNoSkipsReporter, ciReporters } from '@vouchington/vitest/diagnostics'
import { defineConfig } from 'vitest/config'

const reporters = ciReporters({ extraReporters: [new VitestNoSkipsReporter()] })

export default defineConfig({ test: { ...(reporters && { reporters }) } })
```

## `/diagnostics/browser`

The browser-safe entry for Storybook and Vitest browser projects. It exports only
`checkAndRestoreFakeTimers`, `formatFakeTimerLeakDiagnostics`, and `FakeTimerController`, and it
imports no `node:*` module.

## `/effective-timeout`

`effectiveTimeoutCap` is a config plugin. It rejects a project whose effective `testTimeout` or
`hookTimeout` is missing, not finite, not positive, or above the cap (30 seconds by default).
`checkFiniteTimeoutProfiles` proves the cap works by running one scratch project per case.

## `/fixture-deadline`

`createFixtureDeadline(timeoutMs)` returns a function that gives the milliseconds left in one test's
budget, for use as a per-call timeout. It throws once the budget is spent.
