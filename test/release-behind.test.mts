import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { findPackagesBehind } from '../scripts/release-behind.mts'
import type { PackageManifest } from '../scripts/release-workspace.mts'

type Fields = Partial<PackageManifest>

function behind(released: Fields | undefined, current: Fields): string[] {
  const manifest = { name: '@vouchington/example', version: '0.1.0' }
  return findPackagesBehind(
    [{ directory: 'example', manifest: { ...manifest, ...current } }],
    () => released && { ...manifest, ...released },
  )
}

const html = (range: string): Fields => ({ dependencies: { '@jongleberry/vurst-html': range } })

describe('packages behind their first-party dependencies', () => {
  it('names a package whose last release excludes the version the workspace requires', () => {
    expect(behind(html('^0.4.0'), html('^0.8.0'))).toEqual(['@vouchington/example'])
    expect(
      behind(
        { peerDependencies: { valkyries: '^0.18.0' } },
        { peerDependencies: { valkyries: '^0.19.0' } },
      ),
    ).toEqual(['@vouchington/example'])
  })

  it('finds the released range of a dependency that moved to another field', () => {
    const peer = { peerDependencies: { valkyries: '^0.18.0' } }
    expect(behind(peer, { dependencies: { valkyries: '^0.19.0' } })).toEqual([
      '@vouchington/example',
    ])
    expect(behind(peer, { dependencies: { valkyries: '^0.18.0' } })).toEqual([])
  })

  it('leaves out a package whose last release already allows the version', () => {
    expect(behind(html('^3.1.0'), html('^3.2.0'))).toEqual([])
    expect(behind(html('^0.8.0'), html('^0.8.0'))).toEqual([])
  })

  it('leaves out changes that do not reach applications through a first-party range', () => {
    expect(
      behind({ dependencies: { phone: '^3.0.0' } }, { dependencies: { phone: '^4.0.0' } }),
    ).toEqual([])
    expect(
      behind(
        { devDependencies: { valkyries: '^0.18.0' } },
        { devDependencies: { valkyries: '^0.19.0' } },
      ),
    ).toEqual([])
    expect(behind({}, html('^0.8.0'))).toEqual([])
  })

  it('leaves out private packages and packages with no release', () => {
    expect(behind(html('^0.4.0'), { ...html('^0.8.0'), private: true })).toEqual([])
    expect(behind(undefined, html('^0.8.0'))).toEqual([])
  })
})

describe('first-party libraries', () => {
  // The quoted or bare items of the list under the first `key:` line.
  const listUnder = (path: string, key: string): string[] => {
    const lines = readFileSync(path, 'utf8').split('\n')
    const start = lines.findIndex((line) => line.trim() === `${key}:`)
    const rest = lines.slice(start + 1)
    const end = rest.findIndex((line) => !line.trim().startsWith('- '))
    return rest
      .slice(0, end === -1 ? undefined : end)
      .map((line) => line.trim().slice(2).replaceAll("'", ''))
  }
  const libraries = listUnder('pnpm-workspace.yaml', 'minimumReleaseAgeExclude')

  it('are the same in the pnpm and Dependabot configuration', () => {
    expect(libraries).toContain('valkyries')
    expect(listUnder('.github/dependabot.yml', 'exclude')).toEqual(libraries)
  })

  it('all count when a package falls behind, except workspace packages', () => {
    for (const library of libraries) {
      const name = library.replace('*', 'example')
      expect(
        behind({ dependencies: { [name]: '^0.1.0' } }, { dependencies: { [name]: '^0.2.0' } }),
        library,
      ).toEqual(library === '@vouchington/*' ? [] : ['@vouchington/example'])
    }
  })
})
