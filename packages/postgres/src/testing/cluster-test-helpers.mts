import pg from 'pg'
import { useIsolatedDatabaseUrl } from '../test-helpers.mts'

export type TestCluster = ReturnType<typeof useTestCluster>

export function useTestCluster() {
  const pools: pg.Pool[] = []
  const connectionString = useIsolatedDatabaseUrl(async () => {
    await Promise.all(pools.map((pool) => pool.end()))
  })
  return {
    createPool(max = 4) {
      const pool = new pg.Pool({ connectionString, max })
      pools.push(pool)
      return pool
    },
  }
}
