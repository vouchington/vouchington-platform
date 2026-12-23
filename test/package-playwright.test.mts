import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { beforeAll, describe, expect, it } from 'vitest'

const tsc = process.platform === 'win32' ? 'node_modules/.bin/tsc.cmd' : 'node_modules/.bin/tsc'

describe('playwright package publication boundary', () => {
  beforeAll(() => {
    execFileSync(tsc, ['--project', 'packages/playwright/tsconfig.build.json'])
  })

  const manifest = JSON.parse(readFileSync('packages/playwright/package.json', 'utf8')) as {
    dependencies?: Record<string, string>
    exports: Record<string, { import: string; types: string }>
    peerDependencies: Record<string, string>
  }

  it('publishes the root and config entries, importable outside a test run', () => {
    expect(Object.keys(manifest.exports)).toEqual(['.', './config'])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/playwright/${entry.types}`)).toBe(true)
      const { href } = pathToFileURL(resolve('packages/playwright', entry.import))
      execFileSync(
        process.execPath,
        ['--input-type=module', '--eval', `await import(${JSON.stringify(href)})`],
        { stdio: 'pipe' },
      )
    }
  })

  it('requires only Playwright, as a peer', () => {
    expect(manifest.dependencies).toBeUndefined()
    expect(Object.keys(manifest.peerDependencies)).toEqual(['@playwright/test'])
  })

  it('ships no test helpers in the build', () => {
    expect(existsSync('packages/playwright/dist/browser-issue-monitor-test-helpers.mjs')).toBe(
      false,
    )
    expect(existsSync('packages/playwright/dist/config/runtime-fixture-test-helpers.mjs')).toBe(
      false,
    )
  })
})
