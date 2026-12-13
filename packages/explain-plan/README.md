# @vouchington/explain-plan

Dev-time PostgreSQL plan checking for Node.js 24+. It runs `EXPLAIN (ANALYZE, BUFFERS, WAL,
FORMAT JSON)` through an injected connection, walks the plan, and turns it into statistics,
warnings, and regression gates. It has no runtime dependencies and knows no table names: every
policy (large tables, partition naming, thresholds, baselines) is an input. Install it as a dev
dependency; do not import it from request-serving code.

## Capture

```ts
import { explainAnalyze } from '@vouchington/explain-plan'

const result = await explainAnalyze({
  withClient: async (run) => {
    const client = await pool.connect()
    try {
      return await run(client)
    } finally {
      client.release()
    }
  },
  name: 'orders-by-customer',
  text: 'SELECT * FROM orders WHERE customer_id = $1',
  values: [42],
  workMem: '32MB',
})
```

Each capture runs in one transaction that is always rolled back, so data-modifying statements
leave nothing behind. The statement is prepared, its parameters are rendered as typed literals
from `pg_prepared_statements`, and `pg_stat_xact_user_functions` deltas are returned as
`function_calls`. Options: `jit` (default `off`), `planCacheMode`, `localSettings`, `workMem`,
`planOnly`, `setupSql`, `statementTag` (comment prefixed to every issued statement), and
`onCleanupError`. `client` needs only `query(text, values?) => Promise<{ rows }>`, which a `pg`
client satisfies.

With `planOnly: true`, captures skip function tracking and statistics reads and return
`function_calls: []`. Plan-only captures and `explainProbe` therefore need no SET privilege on
`track_functions` unless you explicitly request that setting.

## Probes

`explainProbe(options)` applies `localSettings` such as `{ enable_seqscan: 'off' }` and plans the
statement without executing it. It returns an `ExplainProbeResult` with `{ settings, total_cost, plan }`.
The root node's `Total Cost` supplies `total_cost`, so you can inspect scan nodes and compare costs
without a second planning pass.

Capture files store only `settings` and `total_cost` for each `ExplainProbe`. Keep the plan separate
when adding a probe to `ExplainResult.probes`.

```ts
const { plan, ...probe } = await explainProbe(options)
result.probes = { ...result.probes, [name]: probe }
```

The probe rejects `jit`, `plan_cache_mode`, and (with `workMem`) `work_mem` in `localSettings` because
`explainAnalyze` sets those from its own options.

## Capture files

A capture file stores one run's plans as data, so checks can judge them later without a database.

```ts
import {
  createPlanCapture,
  readPlanCaptureFile,
  writePlanCaptureFile,
} from '@vouchington/explain-plan'

await writePlanCaptureFile(
  'output/plans.json.gz',
  createPlanCapture({
    passes: [firstPass, repeatPass],
    completedScenarioIds,
    metadata: { shard: 'main-1' },
  }),
)
const capture = await readPlanCaptureFile('output/plans.json.gz')
```

The document is `{ format: 'vouchington-explain-plan-capture', version: 1, created_at,
completed_scenario_ids, passes, metadata? }`. `passes` holds one array of `ExplainResult` per
capture pass in capture order; a repeat pass lets a check require a finding to recur. A path ending
in `.gz` is gzip-compressed. `readPlanCaptureFile` and `parsePlanCapture` reject another format or
version and malformed results with a `PlanCaptureFormatError` whose `path` names the bad value
(such as `$.passes[0][3].name`). Fields the format does not define are kept, so an application can
store its own per-result facts and plan contracts beside the standard ones.
`mergePlanCaptures(captures)` joins shard captures pass by pass and rejects a mismatched pass count
or a scenario that appears in two shards.

Version 1 changes only by adding optional fields. Anything else gets a new version number.

## Analyze

- `collectNodes(plan)` returns per-node `NodeStats`. Temp blocks and WAL bytes are exclusive to
  the node (Postgres reports them cumulatively); shared buffers stay cumulative.
- `collectPlanNodes`, `processedRows`, `planNodeUsesIndex`, `sequentiallyScanned`, and
  `hasLaunchedParallelWorkers` are raw-node helpers. `createPartitionResolver(parents)` maps
  partition names (`parent`, `parent__x`, `parent_default`) back to a parent.
- `analyzeResult(result, { largeTables, resolveRelation?, thresholds? })` reports large
  sequential scans, row-estimate mismatches, wide `Append` nodes, high planning ratio, heavy
  shared-buffer use, and resource pressure. `thresholds` overrides any field of
  `DEFAULT_THRESHOLDS`.
- `functionCallReports(results, thresholds?)` finds functions called often, and flags parallel
  plans whose counts are incomplete.
- `getResourcePressureFingerprints(result)` yields stable `Node:relation:kind` strings;
  `findPressureRegressions` and `assertNoPressureRegressions` compare two captures against a
  baseline, requiring WAL pressure to repeat because checkpoint full-page images make it noisy.
- `formatMarkdownReport(results, options)` renders a summary table and warning details.

## Release

The package is at `0.0.0`. A maintainer must bootstrap-publish `0.0.0` and configure npm trusted
publishing before the first release.
