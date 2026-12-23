import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { readForkExitRecords } from './vitest-fork-exit-records.mts'

// File permissions cannot make a file unreadable when the tests run as root.
vi.mock(import('node:fs'), async (importOriginal) => {
  const actual = await importOriginal()
  const readFileSync = ((path: string, encoding: 'utf8') => {
    if (path.endsWith('11.jsonl')) throw new Error('EACCES: permission denied')
    return actual.readFileSync(path, encoding)
  }) as typeof actual.readFileSync
  return { ...actual, readFileSync }
})

const directory = mkdtempSync(join(tmpdir(), 'fork-record-unreadable-'))
afterEach(() => rmSync(directory, { recursive: true, force: true }))

it('skips an unreadable record file and keeps the readable ones', () => {
  writeFileSync(join(directory, '11.jsonl'), '{"kind":"start","pid":11}\n')
  writeFileSync(join(directory, '12.jsonl'), '{"kind":"start","pid":12}\n')

  expect(readForkExitRecords(directory)).toEqual([expect.objectContaining({ pid: 12 })])
})
