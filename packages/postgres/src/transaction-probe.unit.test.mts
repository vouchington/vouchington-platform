import { describe, expect, it } from 'vitest'

import { isInTransaction } from './transaction-probe.mts'

describe('isInTransaction', () => {
  it.each([null, 'X'])('does not guess from the status %s', async (status) => {
    const client = { query: async () => ({ rows: [] }), getTransactionStatus: () => status }
    await expect(isInTransaction(client as never)).rejects.toThrow(
      `Unknown PostgreSQL transaction status: ${status}`,
    )
  })
})
