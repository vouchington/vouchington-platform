import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  AthenaQueryTimeoutError,
  convertAthenaValue,
  runAthenaQuery,
  toAthenaParameter,
  type AthenaExecutionOutput,
  type AthenaQueryClient,
  type AthenaResultsOutput,
  type RunAthenaQueryOptions,
} from './athena.mts'

const ID = { QueryExecutionId: 'query' }

const inState = (State?: string, StateChangeReason?: string): AthenaExecutionOutput => ({
  QueryExecution: { Status: { State, StateChangeReason } },
})

const toRow = (values: (string | undefined)[]) => ({
  Data: values.map((VarCharValue) => ({ VarCharValue })),
})

/** The first page of a SELECT result, whose first row repeats the column names. */
function firstPage(
  columns: [name: string, type: string][],
  rows: (string | undefined)[][],
): AthenaResultsOutput {
  return {
    ResultSet: {
      ResultSetMetadata: { ColumnInfo: columns.map(([Name, Type]) => ({ Name, Type })) },
      Rows: [columns.map(([name]) => name), ...rows].map(toRow),
    },
  }
}

function createClient() {
  return {
    startQueryExecution: vi.fn<AthenaQueryClient['startQueryExecution']>(async () => ID),
    getQueryExecution: vi.fn<AthenaQueryClient['getQueryExecution']>(async () =>
      inState('SUCCEEDED'),
    ),
    getQueryResults: vi.fn<AthenaQueryClient['getQueryResults']>(async () => ({})),
    stopQueryExecution: vi.fn<AthenaQueryClient['stopQueryExecution']>(async () => ({})),
  }
}

describe('runAthenaQuery', () => {
  let client: ReturnType<typeof createClient>
  const onStopError = vi.fn<(error: unknown) => void>()

  const run = (options: Partial<RunAthenaQueryOptions> = {}) =>
    runAthenaQuery({
      client,
      sql: 'SELECT n',
      workgroup: 'reports',
      catalog: 'lake',
      database: 'events',
      onStopError,
      ...options,
    })

  beforeEach(() => {
    vi.useFakeTimers()
    client = createClient()
    onStopError.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts the query with its context, and with parameters only when it has some', async () => {
    const started = {
      QueryString: 'SELECT n',
      WorkGroup: 'reports',
      QueryExecutionContext: { Catalog: 'lake', Database: 'events' },
    }
    await run()
    expect(client.startQueryExecution).toHaveBeenLastCalledWith(started)
    await run({ params: ["o'brien", 7] })
    expect(client.startQueryExecution).toHaveBeenLastCalledWith({
      ...started,
      ExecutionParameters: ["'o''brien'", '7'],
    })
  })

  it('polls more slowly each time, up to the longest wait', async () => {
    const polledAt: number[] = []
    const start = Date.now()
    client.getQueryExecution.mockImplementation(async () => {
      polledAt.push(Date.now() - start)
      return polledAt.length < 5 ? inState('RUNNING') : inState('SUCCEEDED')
    })
    const rows = run({ initialPollMs: 100, maxPollMs: 200 })
    await vi.runAllTimersAsync()
    await expect(rows).resolves.toEqual([])
    expect(polledAt).toEqual([0, 100, 250, 450, 650])
  })

  it.each([
    { initialPollMs: 0 },
    { maxPollMs: 0 },
    { maxPollMs: -1 },
    { initialPollMs: NaN },
    { deadlineMs: NaN },
  ])('refuses %j before it starts a query', async (options) => {
    await expect(run(options)).rejects.toThrow(RangeError)
    expect(client.startQueryExecution).not.toHaveBeenCalled()
  })

  it('returns typed rows from every page', async () => {
    const columns: [string, string][] = [
      ['visits', 'bigint'],
      ['day', 'date'],
    ]
    client.getQueryResults
      .mockResolvedValueOnce({
        ...firstPage(columns, [
          ['12', '2026-12-01'],
          ['7', undefined],
        ]),
        NextToken: 'next',
      })
      .mockResolvedValueOnce({ ResultSet: { Rows: [toRow(['3', '2026-12-03']), {}] } })

    await expect(run()).resolves.toEqual([
      { visits: 12, day: '2026-12-01' },
      { visits: 7, day: null },
      { visits: 3, day: '2026-12-03' },
      { visits: null, day: null },
    ])
    expect(client.getQueryResults.mock.calls).toEqual([
      [{ ...ID, MaxResults: 1000 }],
      [{ ...ID, MaxResults: 1000, NextToken: 'next' }],
    ])
  })

  it('names a column by its label, then its name, then its position', async () => {
    client.getQueryResults.mockResolvedValue({
      ResultSet: {
        ResultSetMetadata: { ColumnInfo: [{ Label: 'total', Name: 'n' }, { Name: 'n' }, {}] },
        Rows: [{}, toRow(['a', 'b', 'c'])],
      },
    })
    await expect(run()).resolves.toEqual([{ total: 'a', n: 'b', 2: 'c' }])
  })

  it('reads no results when told to skip them', async () => {
    await expect(run({ skipResults: true })).resolves.toEqual([])
    expect(client.getQueryResults).not.toHaveBeenCalled()
  })

  it('accepts as many rows as allowed, and throws on one more', async () => {
    client.getQueryResults.mockResolvedValue(firstPage([['n', 'integer']], [['1'], ['2']]))
    await expect(run({ maxRows: 2 })).resolves.toHaveLength(2)
    await expect(run({ maxRows: 1 })).rejects.toMatchObject({
      name: 'AthenaRowLimitError',
      maxRows: 1,
      queryExecutionId: 'query',
    })
  })

  it.each(['FAILED', 'CANCELLED'])('reports a %s query, and does not stop it', async (state) => {
    client.getQueryExecution.mockResolvedValue(inState(state, 'SYNTAX_ERROR'))
    await expect(run()).rejects.toMatchObject({
      name: 'AthenaQueryError',
      queryExecutionId: 'query',
      state,
      reason: 'SYNTAX_ERROR',
    })
    expect(client.stopQueryExecution).not.toHaveBeenCalled()
  })

  it('stops a query that has not finished by its deadline', async () => {
    client.getQueryExecution.mockResolvedValue({})
    const start = Date.now()
    const failure = run({ deadlineMs: 1_200 }).catch((error: unknown) => error)
    await vi.runAllTimersAsync()
    await expect(failure).resolves.toBeInstanceOf(AthenaQueryTimeoutError)
    expect(Date.now() - start).toBe(1_200)
    expect(client.stopQueryExecution).toHaveBeenCalledExactlyOnceWith(ID)
    expect(onStopError).not.toHaveBeenCalled()
  })

  it('stops the query when a poll fails, and throws the first error if that fails too', async () => {
    const pollError = new Error('throttled')
    const stopError = new Error('denied')
    client.getQueryExecution.mockRejectedValue(pollError)
    client.stopQueryExecution.mockRejectedValue(stopError)
    await expect(run()).rejects.toBe(pollError)
    expect(client.stopQueryExecution).toHaveBeenCalledExactlyOnceWith(ID)
    expect(onStopError).toHaveBeenCalledExactlyOnceWith(stopError)
  })

  it('throws when Athena returns no execution ID', async () => {
    client.startQueryExecution.mockResolvedValue({})
    await expect(run()).rejects.toMatchObject({ name: 'AthenaQueryError' })
    expect(client.getQueryExecution).not.toHaveBeenCalled()
  })
})

describe('Athena values', () => {
  it.each([
    ['bigint', '5', 5],
    ['decimal', '1.50', 1.5],
    ['boolean', 'true', true],
    ['boolean', 'false', false],
    ['date', '2026-12-01', '2026-12-01'],
    ['varchar', '5', '5'],
    ['bigint', undefined, null],
  ])('converts a %s cell of %s to %s', (type, value, expected) => {
    expect(convertAthenaValue(type, value)).toBe(expected)
  })

  it('quotes text parameters and refuses numbers that SQL cannot hold', () => {
    expect(toAthenaParameter("a'; DROP TABLE t --")).toBe("'a''; DROP TABLE t --'")
    expect(toAthenaParameter(-1.5)).toBe('-1.5')
    expect(() => toAthenaParameter(Number.NaN)).toThrow(TypeError)
  })
})
