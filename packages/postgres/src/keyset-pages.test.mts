import { describe, expect, it } from 'vitest'

import { executeHandlerWithKeysetPages, readKeysetPages } from './keyset-pages.mts'

/** Walks the rows 1 to `size`, recording each read and each handled batch in order. */
async function walk(size: number, batchSize: number, maxRows: number) {
  const events: string[] = []
  const result = await executeHandlerWithKeysetPages<number>({
    batchSize,
    maxRows,
    readPage: (after = 0, limit) => {
      events.push(`read ${limit} after ${after}`)
      const count = Math.max(0, Math.min(limit, size - after))
      return Promise.resolve(Array.from({ length: count }, (_, index) => after + index + 1))
    },
    handler: async (rows) => {
      await Promise.resolve()
      events.push(`handled ${rows.join(',')}`)
    },
  })
  return { events, result }
}

describe('executeHandlerWithKeysetPages', () => {
  it('handles nothing for an empty source', async () => {
    expect(await walk(0, 2, 10)).toEqual({
      events: ['read 2 after 0'],
      result: { hasMore: false },
    })
  })

  it('finishes each batch before the next read, and stops at a short page', async () => {
    expect(await walk(5, 2, 10)).toEqual({
      events: [
        'read 2 after 0',
        'handled 1,2',
        'read 2 after 2',
        'handled 3,4',
        'read 2 after 4',
        'handled 5',
      ],
      result: { hasMore: false, lastRow: 5 },
    })
  })

  it('reads once more when the last page was full', async () => {
    expect(await walk(4, 2, 10)).toEqual({
      events: ['read 2 after 0', 'handled 1,2', 'read 2 after 2', 'handled 3,4', 'read 2 after 4'],
      result: { hasMore: false, lastRow: 4 },
    })
  })

  it('reads one row past maxRows to learn whether more remain, without handling it', async () => {
    const events = ['read 2 after 0', 'handled 1,2', 'read 3 after 2', 'handled 3,4']
    expect(await walk(4, 2, 4)).toEqual({ events, result: { hasMore: false, lastRow: 4 } })
    expect(await walk(5, 2, 4)).toEqual({ events, result: { hasMore: true, lastRow: 4 } })
  })

  it('reads a single page when maxRows is smaller than batchSize', async () => {
    expect(await walk(10, 5, 3)).toEqual({
      events: ['read 4 after 0', 'handled 1,2,3'],
      result: { hasMore: true, lastRow: 3 },
    })
  })

  it('walks the whole source when maxRows is Infinity', async () => {
    const { events, result } = await walk(5, 2, Number.POSITIVE_INFINITY)
    expect(events.filter((event) => event.startsWith('handled'))).toEqual([
      'handled 1,2',
      'handled 3,4',
      'handled 5',
    ])
    expect(result).toEqual({ hasMore: false, lastRow: 5 })
  })

  it('only reports whether rows exist when maxRows is 0', async () => {
    expect(await walk(1, 2, 0)).toEqual({ events: ['read 1 after 0'], result: { hasMore: true } })
  })

  it.each([
    { batchSize: 0, maxRows: 10, message: 'batchSize must be at least 1' },
    { batchSize: Number.NaN, maxRows: 10, message: 'batchSize must be at least 1' },
    { batchSize: 2, maxRows: -1, message: 'maxRows must not be negative' },
  ])('refuses batchSize $batchSize with maxRows $maxRows', async (options) => {
    await expect(walk(3, options.batchSize, options.maxRows)).rejects.toThrow(
      new RangeError(options.message),
    )
  })
})

describe('readKeysetPages', () => {
  it('stops reading when the consumer stops', async () => {
    let reads = 0
    const readPage = (_after: number | undefined, limit: number) => {
      reads += 1
      return Promise.resolve(Array.from({ length: limit }, (_, index) => index))
    }
    for await (const batch of readKeysetPages({ batchSize: 2, maxRows: 10, readPage })) {
      expect(batch).toEqual([0, 1])
      break
    }
    expect(reads).toBe(1)
  })
})
