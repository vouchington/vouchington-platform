import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

import { beforeAll, describe, expect, it } from 'vitest'

const tsc = process.platform === 'win32' ? 'node_modules/.bin/tsc.cmd' : 'node_modules/.bin/tsc'

type Manifest = {
  dependencies?: Record<string, string>
  exports: Record<string, { import: string; types: string }>
  peerDependencies?: Record<string, string>
}

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(`packages/${directory}/package.json`, 'utf8')) as Manifest
}

describe('postgres-testing package publication boundary', () => {
  beforeAll(() => {
    execFileSync(tsc, ['--project', 'packages/postgres/tsconfig.build.json'])
    execFileSync(tsc, ['--project', 'packages/postgres-testing/tsconfig.build.json'])
  })

  const manifest = readManifest('postgres-testing')

  it('publishes explicit subpaths only, with no root export', () => {
    expect(Object.keys(manifest.exports)).toEqual(['./faults', './shared-db-scope-guard'])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/postgres-testing/${entry.types}`)).toBe(true)
      expect(existsSync(`packages/postgres-testing/${entry.import}`)).toBe(true)
    }
  })

  it('keeps Vitest out of the runtime postgres package', () => {
    expect(manifest.dependencies).toBeUndefined()
    expect(Object.keys(manifest.peerDependencies ?? {})).toEqual([
      '@vouchington/postgres',
      'vitest',
    ])
    const runtime = readManifest('postgres')
    expect({ ...runtime.dependencies, ...runtime.peerDependencies }).not.toHaveProperty('vitest')
  })
})
