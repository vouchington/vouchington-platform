import type { SqlQueryResult, SqlStatementInput } from '@vouchington/postgres/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  interceptPostgresTransactionsForTest,
  observePostgresWritesForTest,
  rejectNextPostgresTransactionForTest,
  rejectPostgresWriteForTest,
} from './index.mts'

const RESULT = { command: 'UPDATE', rowCount: 1, oid: 0, fields: [], rows: [] }

function createTarget() {
  const write = async (_input: SqlStatementInput): Promise<SqlQueryResult> => RESULT
  return { target: { write }, write }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('helpers stacked on one method', () => {
  it.each(['first', 'second'])('keeps the other helper when the %s is restored', async (gone) => {
    const { target, write } = createTarget()
    const restoreReject = rejectPostgresWriteForTest(target, '/* a */', new Error('a'))
    const observed = observePostgresWritesForTest(target, '/* b */')

    await expect(target.write('/* a */')).rejects.toThrow('a')
    await expect(target.write('/* b */')).resolves.toBe(RESULT)
    await expect(target.write('/* neither */')).resolves.toBe(RESULT)
    expect(observed.writes).toHaveLength(1)

    if (gone === 'first') {
      restoreReject()
      restoreReject()
      await expect(target.write('/* a */')).resolves.toBe(RESULT)
      await target.write('/* b */')
      expect(observed.writes).toHaveLength(2)
      observed.restore()
    } else {
      observed.restore()
      await target.write('/* b */')
      expect(observed.writes).toHaveLength(1)
      await expect(target.write('/* a */')).rejects.toThrow('a')
      restoreReject()
    }
    expect(target.write).toBe(write)
  })

  it('stacks transaction helpers and removes only the restored one', async () => {
    const transaction = Object.assign(async () => RESULT, {
      commit: async () => {},
      [Symbol.asyncDispose]: async () => {},
    })
    const target = { beginTransaction: async () => transaction }
    const seen: string[] = []
    const intercept = (name: string) =>
      interceptPostgresTransactionsForTest(target, (tx) => {
        seen.push(name)
        return tx
      })
    const restoreInner = intercept('inner')
    const restoreOuter = intercept('outer')
    const restoreReject = rejectNextPostgresTransactionForTest(target, new Error('begin'))

    await expect(target.beginTransaction()).rejects.toThrow('begin')
    await target.beginTransaction()
    expect(seen).toEqual(['inner', 'outer'])

    restoreReject()
    restoreInner()
    await target.beginTransaction()
    expect(seen).toEqual(['inner', 'outer', 'outer'])
    restoreOuter()
  })

  it("passes through to the caller's mock and puts it back", async () => {
    const write = vi.fn<(input: SqlStatementInput) => Promise<SqlQueryResult>>(async () => RESULT)
    const target = { write }
    const restore = rejectPostgresWriteForTest(target, '/* a */', new Error('a'))

    await expect(target.write('/* a */')).rejects.toThrow('a')
    await expect(target.write('/* b */')).resolves.toBe(RESULT)
    expect(write).toHaveBeenCalledExactlyOnceWith('/* b */')
    restore()
    expect(target.write).toBe(write)
  })

  it.each(['the same helper', 'a later helper'])(
    "puts the caller's mock back through %s after Vitest restored every mock",
    (through) => {
      const write = vi.fn<(input: SqlStatementInput) => Promise<SqlQueryResult>>(async () => RESULT)
      const target = { write }
      const restore = rejectPostgresWriteForTest(target, '/* a */', new Error('a'))
      vi.restoreAllMocks()

      if (through === 'the same helper') restore()
      else rejectPostgresWriteForTest(target, '/* b */', new Error('b'))()
      expect(target.write).toBe(write)
    },
  )

  it('ignores a restore that runs after Vitest restored every mock', async () => {
    const { target } = createTarget()
    const restoreStale = rejectPostgresWriteForTest(target, '/* a */', new Error('stale'))
    vi.restoreAllMocks()
    const restore = rejectPostgresWriteForTest(target, '/* a */', new Error('current'))

    restoreStale()
    await expect(target.write('/* a */')).rejects.toThrow('current')
    restore()
  })

  it('does not bring back helpers that Vitest reset', async () => {
    const { target } = createTarget()
    rejectPostgresWriteForTest(target, '/* a */', new Error('a'))
    vi.resetAllMocks()
    const restore = rejectPostgresWriteForTest(target, '/* b */', new Error('b'))

    await expect(target.write('/* a */')).resolves.toBe(RESULT)
    await expect(target.write('/* b */')).rejects.toThrow('b')
    restore()
  })
})
