import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { beforeAll, describe, expect, it } from 'vitest'

const tsc = process.platform === 'win32' ? 'node_modules/.bin/tsc.cmd' : 'node_modules/.bin/tsc'

describe('vitest package publication boundary', () => {
  beforeAll(() => {
    execFileSync(tsc, ['--project', 'packages/vitest/tsconfig.build.json'])
  })

  const manifest = JSON.parse(readFileSync('packages/vitest/package.json', 'utf8')) as {
    dependencies?: Record<string, string>
    exports: Record<string, { import: string; types: string }>
    peerDependencies: Record<string, string>
  }

  it('publishes explicit subpaths only, with no root export', () => {
    expect(Object.keys(manifest.exports)).toEqual([
      './diagnostics',
      './diagnostics/browser',
      './effective-timeout',
      './fixture-deadline',
    ])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/vitest/${entry.types}`)).toBe(true)
      const { href } = pathToFileURL(resolve('packages/vitest', entry.import))
      execFileSync(
        process.execPath,
        ['--input-type=module', '--eval', `await import(${JSON.stringify(href)})`],
        { stdio: 'pipe' },
      )
    }
  })

  it('requires only Vitest, as a peer', () => {
    expect(manifest.dependencies).toBeUndefined()
    expect(Object.keys(manifest.peerDependencies)).toEqual(['vitest'])
  })
})
