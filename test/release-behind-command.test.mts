import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = join(process.cwd(), 'scripts/release.mts')
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'release-behind-'))
  git('init', '--quiet')
  writeManifest('html', '^0.4.0')
  writeManifest('utils', '^0.4.0')
  git('add', 'packages')
  git('commit', '--quiet', '-m', 'Release')
  git('tag', 'html-v0.1.0')
  git('tag', 'utils-v0.1.0')
  writeManifest('html', '^0.8.0')
  writeFileSync(
    join(root, 'plan.json'),
    JSON.stringify({
      changedManifests: ['packages/utils/package.json'],
      releases: [
        {
          bump: 'patch',
          directory: 'utils',
          fromVersion: '0.0.9',
          name: '@vouchington/utils',
          toVersion: '0.1.0',
        },
      ],
      selectedPackage: '@vouchington/utils',
    }),
  )
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('release.mts behind', () => {
  it('prints each package that is behind with a minor bump when the last release is complete', () => {
    fakeGh('exit 0')
    expect(behind()).toBe('@vouchington/html minor')
  })

  it('prints only the last release with its own bump when that release is unfinished', () => {
    fakeGh('case "$2" in */releases/tags/*) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;; esac')
    expect(behind()).toBe('@vouchington/utils patch')
  })
})

function behind(): string {
  return execFileSync(process.execPath, [script, 'behind', 'plan.json'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(root, 'bin')}${delimiter}${process.env['PATH']}` },
  })
}

function fakeGh(body: string): void {
  mkdirSync(join(root, 'bin'))
  writeFileSync(join(root, 'bin', 'gh'), `#!/bin/sh\n${body}\n`)
  chmodSync(join(root, 'bin', 'gh'), 0o755)
}

function writeManifest(directory: string, range: string): void {
  const path = join(root, 'packages', directory)
  mkdirSync(path, { recursive: true })
  writeFileSync(
    join(path, 'package.json'),
    JSON.stringify({
      name: `@vouchington/${directory}`,
      version: '0.1.0',
      dependencies: { '@jongleberry/vurst-html': range },
    }),
  )
}

function git(...arguments_: string[]): void {
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
  execFileSync('git', [...identity, '-c', 'commit.gpgsign=false', ...arguments_], { cwd: root })
}
