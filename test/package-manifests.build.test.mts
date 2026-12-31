import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { describe, expect, it } from 'vitest'

const caretSemverRange =
  /^\^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u
const packages = [
  'csv',
  'html-utils',
  'html-sanitizer',
  'localization',
  'localization-compiler',
  'phone-validation',
  'uuid-v7',
  'dynamic-config',
  'frontmatter',
  'browser-crawl',
  'domain-verification',
  'wikimedia',
  'memberships',
  'worker-runtime',
  'typed-entities',
  'edge',
  'oauth-server',
  'email',
  'stripe',
  'explain-plan',
]

describe('runtime package manifests', () => {
  it.each(packages)('publishes a single explicit public API for %s', (directory) => {
    const manifest = JSON.parse(readFileSync(`packages/${directory}/package.json`, 'utf8')) as {
      exports: Record<string, { import: string; types: string }>
      files: string[]
    }
    expect(Object.keys(manifest.exports)).toEqual(
      directory === 'worker-runtime'
        ? ['.', './glide-mq', './sqs', './schedule-manifest', './testing']
        : directory === 'localization'
          ? ['.', './react']
          : ['.'],
    )
    const entry = manifest.exports['.']!
    expect(existsSync(`packages/${directory}/${entry.import.replace('./', '')}`)).toBe(true)
    expect(existsSync(`packages/${directory}/${entry.types.replace('./', '')}`)).toBe(true)
    expect(manifest.files).toContain('LICENSE')
    expect(manifest.files).toContain('README.md')
    expect(() =>
      importBuiltModule(`packages/${directory}/${entry.import.replace('./', '')}`),
    ).not.toThrow()
  })

  it('publishes the root and edge entries for rate-limit with caret peer ranges', () => {
    const manifest = JSON.parse(readFileSync('packages/rate-limit/package.json', 'utf8')) as {
      exports: Record<string, { import: string; types: string }>
      peerDependencies: Record<string, string>
      files: string[]
    }
    expect(Object.keys(manifest.exports)).toEqual(['.', './edge'])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/rate-limit/${entry.import.replace('./', '')}`)).toBe(true)
      expect(existsSync(`packages/rate-limit/${entry.types.replace('./', '')}`)).toBe(true)
      expect(() =>
        importBuiltModule(`packages/rate-limit/${entry.import.replace('./', '')}`),
      ).not.toThrow()
    }
    expect(manifest.files).toEqual(['dist', 'README.md', 'LICENSE'])
    for (const range of Object.values(manifest.peerDependencies)) expectCaretSemverRange(range)
  })

  it('publishes api-client with React as an optional peer of the paginated-list subpath only', () => {
    const manifest = JSON.parse(readFileSync('packages/api-client/package.json', 'utf8')) as {
      dependencies?: Record<string, string>
      exports: Record<string, { import: string; types: string }>
      peerDependencies: Record<string, string>
      peerDependenciesMeta: Record<string, { optional?: boolean }>
    }
    expect(Object.keys(manifest.exports)).toEqual(['.', './paginated-list'])
    expect(manifest.dependencies).toBeUndefined()
    expect(manifest.peerDependenciesMeta['react']?.optional).toBe(true)
    expectCaretSemverRange(manifest.peerDependencies['react'])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/api-client/${entry.import.replace('./', '')}`)).toBe(true)
      expect(existsSync(`packages/api-client/${entry.types.replace('./', '')}`)).toBe(true)
      expect(() =>
        importBuiltModule(`packages/api-client/${entry.import.replace('./', '')}`),
      ).not.toThrow()
    }
    const root = readFileSync('packages/api-client/dist/index.mjs', 'utf8')
    expect(root).not.toMatch(/from 'react'/u)
  })

  it.each(['react-focus', 'react-unsaved-changes'])(
    'publishes %s with React as its only, required peer',
    (name) => {
      const manifest = JSON.parse(readFileSync(`packages/${name}/package.json`, 'utf8')) as {
        dependencies?: Record<string, string>
        exports: Record<string, { import: string; types: string }>
        peerDependencies: Record<string, string>
        peerDependenciesMeta?: Record<string, { optional?: boolean }>
      }
      expect(manifest.dependencies).toBeUndefined()
      expect(Object.keys(manifest.peerDependencies)).toEqual(['react'])
      expect(manifest.peerDependenciesMeta?.react?.optional).not.toBe(true)
      expectCaretSemverRange(manifest.peerDependencies['react'] ?? '')
      const entry = manifest.exports['.']
      if (!entry) throw new Error('missing root export')
      expect(existsSync(`packages/${name}/${entry.types.replace('./', '')}`)).toBe(true)
      expect(() =>
        importBuiltModule(`packages/${name}/${entry.import.replace('./', '')}`),
      ).not.toThrow()
    },
  )

  it('publishes script-loader with React as a required peer and only the platform utils as a dependency', () => {
    const manifest = JSON.parse(readFileSync('packages/script-loader/package.json', 'utf8')) as {
      dependencies?: Record<string, string>
      exports: Record<string, { import: string; types: string }>
      peerDependencies: Record<string, string>
      peerDependenciesMeta?: Record<string, { optional?: boolean }>
    }
    expect(Object.keys(manifest.exports)).toEqual([
      '.',
      './turnstile',
      './google-sign-in',
      './apple-sign-in',
      './facebook-sign-in',
      './recaptcha',
      './testing',
    ])
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(['@vouchington/utils'])
    expect(manifest.peerDependenciesMeta?.react?.optional).not.toBe(true)
    const react = manifest.peerDependencies['react']
    if (!react) throw new Error('missing react peer')
    expectCaretSemverRange(react)
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/script-loader/${entry.import.replace('./', '')}`)).toBe(true)
      expect(existsSync(`packages/script-loader/${entry.types.replace('./', '')}`)).toBe(true)
      expect(() =>
        importBuiltModule(`packages/script-loader/${entry.import.replace('./', '')}`),
      ).not.toThrow()
    }
  })

  it('publishes the root, node, and browser entries for sentry with caret peer ranges', () => {
    const manifest = JSON.parse(readFileSync('packages/sentry/package.json', 'utf8')) as {
      exports: Record<string, { import: string; types: string }>
      peerDependencies: Record<string, string>
      dependencies: Record<string, string>
      files: string[]
    }
    expect(Object.keys(manifest.exports)).toEqual(['.', './node', './browser'])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/sentry/${entry.import.replace('./', '')}`)).toBe(true)
      expect(existsSync(`packages/sentry/${entry.types.replace('./', '')}`)).toBe(true)
      expect(() =>
        importBuiltModule(`packages/sentry/${entry.import.replace('./', '')}`),
      ).not.toThrow()
    }
    expect(manifest.files).toEqual(['dist', 'README.md', 'LICENSE'])
    for (const range of Object.values(manifest.peerDependencies)) expectCaretSemverRange(range)
    expectCaretSemverRange(manifest.dependencies['@vouchington/utils'])
  })

  it('publishes the providers and structured-decisions entries for ai with caret ranges', () => {
    const manifest = JSON.parse(readFileSync('packages/ai/package.json', 'utf8')) as {
      exports: Record<string, { import: string; types: string }>
      peerDependencies: Record<string, string>
      files: string[]
    }
    expect(Object.keys(manifest.exports)).toEqual([
      './openai',
      './providers',
      './structured-decisions',
      './usage',
    ])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/ai/${entry.import.replace('./', '')}`)).toBe(true)
      expect(existsSync(`packages/ai/${entry.types.replace('./', '')}`)).toBe(true)
      expect(() => importBuiltModule(`packages/ai/${entry.import.replace('./', '')}`)).not.toThrow()
    }
    expect(manifest.files).toEqual(['dist', 'README.md', 'LICENSE'])
    for (const range of Object.values(manifest.peerDependencies)) expectCaretSemverRange(range)
  })

  it('publishes oauth-client as subpath-only with a caret SDK peer', () => {
    const manifest = JSON.parse(readFileSync('packages/oauth-client/package.json', 'utf8')) as {
      version: string
      dependencies: Record<string, string>
      exports: Record<string, { import: string; types: string }>
      peerDependencies: Record<string, string>
      files: string[]
    }
    expect(Object.keys(manifest.exports)).toEqual(['./atproto'])
    const entry = manifest.exports['./atproto']!
    expect(existsSync(`packages/oauth-client/${entry.import.replace('./', '')}`)).toBe(true)
    expect(existsSync(`packages/oauth-client/${entry.types.replace('./', '')}`)).toBe(true)
    expect(manifest.files).toEqual(['dist', 'README.md', 'LICENSE'])
    // The alias keeps Bun from substituting its built-in undici for the package.
    const { undici_v8: undici, ...dependencies } = manifest.dependencies
    expect(undici).toMatch(/^npm:undici@\^8\./u)
    expectCaretSemverRange(undici!.replace('npm:undici@', ''))
    for (const range of Object.values(dependencies)) expectCaretSemverRange(range)
    for (const range of Object.values(manifest.peerDependencies)) expectCaretSemverRange(range)
  })

  it('publishes per-service aws subpaths with optional caret SDK peers', () => {
    const manifest = JSON.parse(readFileSync('packages/aws/package.json', 'utf8')) as {
      exports: Record<string, { import: string; types: string }>
      peerDependencies: Record<string, string>
      files: string[]
    }
    expect(Object.keys(manifest.exports)).toEqual([
      './ses',
      './sqs',
      './firehose',
      './cloudwatch',
      './athena',
      './request-handler',
      './errors',
      './testing',
    ])
    for (const entry of Object.values(manifest.exports)) {
      expect(existsSync(`packages/aws/${entry.import.replace('./', '')}`)).toBe(true)
      expect(existsSync(`packages/aws/${entry.types.replace('./', '')}`)).toBe(true)
    }
    expect(manifest.files).toEqual(['dist', 'README.md', 'LICENSE'])
    for (const range of Object.values(manifest.peerDependencies)) expectCaretSemverRange(range)
  })

  it('declares a publishable UUIDv7 dependency from session-jwt', () => {
    const manifest = JSON.parse(readFileSync('packages/session-jwt/package.json', 'utf8')) as {
      dependencies: Record<string, string>
    }
    expectCaretSemverRange(manifest.dependencies['@vouchington/uuid-v7'])
  })

  it('declares GlideMQ as the worker runtime peer and development dependency', () => {
    const manifest = JSON.parse(readFileSync('packages/worker-runtime/package.json', 'utf8')) as {
      devDependencies: Record<string, string>
      peerDependencies: Record<string, string>
    }
    const developmentRange = manifest.devDependencies['glide-mq']
    const peerRange = manifest.peerDependencies['glide-mq']
    expectCaretSemverRange(developmentRange)
    expectCaretSemverRange(peerRange)
    expect(caretRangeIncludesLowerBound(peerRange, developmentRange)).toBe(true)
  })

  it('declares Vitest as an optional peer for the worker-runtime testing subpath only', () => {
    const manifest = JSON.parse(readFileSync('packages/worker-runtime/package.json', 'utf8')) as {
      devDependencies: Record<string, string>
      peerDependencies: Record<string, string>
      peerDependenciesMeta: Record<string, { optional?: boolean }>
      exports: Record<string, { import: string; types: string }>
    }
    expect(manifest.peerDependenciesMeta['vitest']).toEqual({ optional: true })
    expectCaretSemverRange(manifest.peerDependencies['vitest'])
    expect(
      caretRangeIncludesLowerBound(
        manifest.peerDependencies['vitest'],
        manifest.devDependencies['vitest'],
      ),
    ).toBe(true)
    const testing = manifest.exports['./testing']!
    expect(existsSync(`packages/worker-runtime/${testing.import.replace('./', '')}`)).toBe(true)
    expect(existsSync(`packages/worker-runtime/${testing.types.replace('./', '')}`)).toBe(true)
    const root = readFileSync('packages/worker-runtime/dist/index.mjs', 'utf8')
    expect(root).not.toContain('vitest')
    expect(readFileSync('packages/worker-runtime/dist/queue-selection.mjs', 'utf8')).not.toContain(
      'vitest',
    )
  })

  it('keeps the glide-mq runtime free of the testing entry and its decorator slot test-framework free', () => {
    for (const file of [
      'glide-mq/index.mjs',
      'glide-mq/runtime.mjs',
      'test-processor-decorator.mjs',
    ]) {
      const source = readFileSync(`packages/worker-runtime/dist/${file}`, 'utf8')
      expect(source).not.toMatch(/from ['"][^'"]*(vitest|glide-mq\/testing|\/testing\/)/)
    }
    expect(readFileSync('packages/worker-runtime/dist/testing/index.mjs', 'utf8')).toContain(
      'test-processor-decorator',
    )
  })
})

function importBuiltModule(file: string): void {
  const url = JSON.stringify(pathToFileURL(resolve(file)).href)
  const script = `const api = await import(${url}); if (typeof api.closeManagedValkeyClients === 'function') await api.closeManagedValkeyClients()`
  execFileSync(process.execPath, ['--input-type=module', '--eval', script], { stdio: 'pipe' })
}

function expectCaretSemverRange(value: string): void {
  expect(value).toMatch(caretSemverRange)
}

function caretRangeIncludesLowerBound(range: string, candidate: string): boolean {
  const [major, minor, patch] = parseCaretRange(range)
  const [candidateMajor, candidateMinor, candidatePatch] = parseCaretRange(candidate)
  const candidateAtOrAboveFloor =
    candidateMajor > major ||
    (candidateMajor === major && candidateMinor > minor) ||
    (candidateMajor === major && candidateMinor === minor && candidatePatch >= patch)
  if (!candidateAtOrAboveFloor) return false
  if (major > 0) return candidateMajor === major
  if (minor > 0) return candidateMajor === 0 && candidateMinor === minor
  return candidateMajor === 0 && candidateMinor === 0 && candidatePatch === patch
}

function parseCaretRange(value: string): [number, number, number] {
  const match = caretSemverRange.exec(value)
  if (!match) throw new Error(`Invalid caret SemVer range: ${value}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}
