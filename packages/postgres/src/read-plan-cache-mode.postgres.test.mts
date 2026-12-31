import { expect, it } from 'vitest'

import { createPsql } from './create-psql.mts'
import { databaseUrl } from './test-helpers.mts'

const settings = `/* planSettings */ SELECT current_setting('plan_cache_mode') AS plan_cache_mode,
  current_setting('jit') AS jit`

it('sets plan_cache_mode on read connections only and keeps jit off', async () => {
  const psql = createPsql({
    connectionString: databaseUrl(),
    readPlanCacheMode: 'force_generic_plan',
  })
  try {
    const read = await psql.read(settings)
    expect(read.rows).toEqual([{ plan_cache_mode: 'force_generic_plan', jit: 'off' }])
    const write = await psql.write(settings)
    expect(write.rows).toEqual([{ plan_cache_mode: 'auto', jit: 'off' }])
    const lock = await psql.advisoryLockPool.query(settings)
    expect(lock.rows).toEqual([{ plan_cache_mode: 'auto', jit: 'off' }])
  } finally {
    await psql.close()
  }
})

it('lets a read transaction opt out for its own statements', async () => {
  const psql = createPsql({
    connectionString: databaseUrl(),
    env: { NODE_ENV: 'test', PG_TEST_POOL_MAX: '1' },
    readPlanCacheMode: 'force_generic_plan',
  })
  try {
    {
      await using transaction = await psql.beginTransaction({ client: psql.readPool })
      await transaction(`/* optOut */ SET LOCAL plan_cache_mode = 'force_custom_plan'`)
      const inside = await transaction(settings)
      expect(inside.rows).toMatchObject([{ plan_cache_mode: 'force_custom_plan' }])
      await transaction.commit()
    }
    const after = await psql.read(settings)
    expect(after.rows).toMatchObject([{ plan_cache_mode: 'force_generic_plan' }])
  } finally {
    await psql.close()
  }
})
