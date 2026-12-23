import { describe, expect, it, vi } from 'vitest'

import {
  DnsTimeoutError,
  hasDnsTxtRecord,
  resolveMxRecords,
  resolveTxtRecords,
  type DnsClock,
  type MxRecord,
} from './dns.mts'

describe('resolveTxtRecords', () => {
  it('joins split TXT chunks while preserving individual records', async () => {
    const lookup = vi
      .fn()
      .mockResolvedValue([['one', 'two'], ['three'], ['verification=', 'token']])
    await expect(resolveTxtRecords('example.test', { lookup })).resolves.toEqual([
      'onetwo',
      'three',
      'verification=token',
    ])
    await expect(hasDnsTxtRecord('example.test', 'verification=token', { lookup })).resolves.toBe(
      true,
    )
    await expect(hasDnsTxtRecord('example.test', 'missing', { lookup })).resolves.toBe(false)
  })

  it('retries only timed-out lookups', async () => {
    const { clock, fire } = clockFixture()
    const lookup = vi
      .fn()
      .mockResolvedValueOnce(new Promise<string[][]>(() => {}))
      .mockResolvedValueOnce([['ok']])
    const pending = resolveTxtRecords('example.test', { lookup, clock, timeoutMs: 1, retries: 1 })
    fire()
    await expect(pending).resolves.toEqual(['ok'])
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('returns the definitive lookup error and timeout after the configured attempts', async () => {
    const failure = new Error('NXDOMAIN')
    await expect(
      resolveTxtRecords('example.test', {
        lookup: async () => {
          throw failure
        },
      }),
    ).rejects.toBe(failure)
    const { clock, fire } = clockFixture()
    const lookup = vi.fn().mockResolvedValue(new Promise<string[][]>(() => {}))
    const pending = resolveTxtRecords('example.test', { lookup, clock, timeoutMs: 1, retries: 1 })
    fire()
    await Promise.resolve()
    fire()
    await expect(pending).rejects.toBeInstanceOf(DnsTimeoutError)
    expect(lookup).toHaveBeenCalledTimes(2)
    await expect(
      resolveTxtRecords('example.test', {
        lookup: async () => {
          throw 'unavailable'
        },
      }),
    ).rejects.toThrow('unavailable')
  })

  it('validates retry and timeout configuration', async () => {
    for (const overrides of [{ timeoutMs: 0 }, { retries: -1 }, { retries: 0.5 }]) {
      await expect(
        resolveTxtRecords('example.test', { lookup: async () => [], ...overrides }),
      ).rejects.toThrow('safe integer')
    }
  })
})

describe('resolveMxRecords', () => {
  const records: MxRecord[] = [
    { exchange: 'mx2.example.test', priority: 20 },
    { exchange: 'mx1.example.test', priority: 10 },
  ]

  it('returns the records and retries a timed-out lookup', async () => {
    const { clock, fire } = clockFixture()
    const lookup = vi
      .fn<(hostname: string) => Promise<MxRecord[]>>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(records)
    const pending = resolveMxRecords('example.test', { lookup, clock })
    fire()
    await expect(pending).resolves.toEqual(records)
    expect(lookup).toHaveBeenNthCalledWith(2, 'example.test')
  })

  it('names the record type in a timeout and passes other failures through', async () => {
    const { clock, fire } = clockFixture()
    const pending = resolveMxRecords('example.test', {
      lookup: () => new Promise(() => {}),
      clock,
      retries: 0,
    })
    fire()
    await expect(pending).rejects.toEqual(new DnsTimeoutError(undefined, 'MX'))
    await expect(pending).rejects.toThrow('DNS MX lookup timed out')

    const failure = new Error('ENOTFOUND')
    const lookup = vi.fn<(hostname: string) => Promise<MxRecord[]>>().mockRejectedValue(failure)
    await expect(resolveMxRecords('example.test', { lookup })).rejects.toBe(failure)
    expect(lookup).toHaveBeenCalledOnce()
  })
})

function clockFixture() {
  let callback: (() => void) | undefined
  const clock: DnsClock = {
    setTimeout: vi.fn((next: () => void) => {
      callback = next
      return 0 as unknown as ReturnType<typeof setTimeout>
    }),
    clearTimeout: vi.fn(),
  }
  return { clock, fire: () => callback?.() }
}
