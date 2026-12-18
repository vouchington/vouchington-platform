import { expect, it } from 'vitest'

import { createPsql } from './create-psql.mts'

it('passes pool minimums to the read and write pools only', async () => {
  const psql = createPsql({
    connectionString: 'postgres://localhost/unused',
    env: { NODE_ENV: 'production', PG_READ_POOL_MIN: '2', PG_WRITE_POOL_MIN: '1' },
  })
  try {
    expect(psql.readPool.options.min).toBe(2)
    expect(psql.writePool.options.min).toBe(1)
    expect(psql.advisoryLockPool.options.min).toBe(0)
  } finally {
    await psql.close()
  }
})
