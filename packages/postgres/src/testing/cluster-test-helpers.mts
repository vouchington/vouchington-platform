import pg from 'pg'
import { useIsolatedDatabaseUrl } from '../test-helpers.mts'

export type TestCluster = ReturnType<typeof useTestCluster>

export function useTestCluster() {
  const pools: pg.Pool[] = []
  const disconnected: Promise<void>[] = []
  const connectionString = useIsolatedDatabaseUrl(async () => {
    await Promise.all(pools.map((pool) => pool.end()))
    await Promise.all(disconnected)
  })
  return {
    createPool(max = 4) {
      const pool = new pg.Pool({ connectionString, max })
      pool.on('connect', (client) => {
        disconnected.push(
          new Promise<void>((resolve) => {
            client.once('end', resolve)
          }),
        )
      })
      pools.push(pool)
      return pool
    },
  }
}
