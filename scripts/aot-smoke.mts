import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Manifest {
  name: string
  version: string
  exports: Record<string, { aot?: string; import: string }>
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

function manifest(directory: string): Manifest {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest
}

const excluded = new Set(['api-client', 'html-sanitizer', 'script-loader', 'explain-plan'])

export function checkPackedAot(dir: string): void {
  const packages = readdirSync('packages')
    .filter((name) => !excluded.has(name))
    .map((name) => manifest(join('packages', name)))
  const filters = packages.flatMap((pkg) => ['--filter', pkg.name])
  execFileSync('pnpm', [...filters, 'pack', '--pack-destination', dir, '--silent'], {
    stdio: 'inherit',
  })
  const dependencies: Record<string, string> = {}
  const overrides: Record<string, string> = {}
  for (const pkg of packages) {
    const file = 'file:' + pkg.name.slice(1).replace('/', '-') + '-' + pkg.version + '.tgz'
    overrides[pkg.name] = file
    dependencies[pkg.name] = file
    for (const [peer, range] of Object.entries(pkg.peerDependencies ?? {})) {
      dependencies[peer] = pkg.devDependencies?.[peer] ?? range
    }
  }
  // Keep the workspace release-age policy and force transitive consumers onto the same tarballs.
  const config = readFileSync('pnpm-workspace.yaml', 'utf8')
  writeFileSync(
    join(dir, 'pnpm-workspace.yaml'),
    config + '\noverrides: ' + JSON.stringify(overrides) + '\n',
  )
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', dependencies }))
  execFileSync('pnpm', ['install', '--no-frozen-lockfile'], { cwd: dir, stdio: 'inherit' })

  const lines: string[] = []
  const identity: string[] = []
  for (const pkg of packages) {
    const root = join(dir, 'node_modules', pkg.name)
    const packed = manifest(root)
    assert.deepEqual(packed.exports, pkg.exports)
    for (const [key, entry] of Object.entries(packed.exports)) {
      const id = pkg.name + key.slice(1)
      assert.deepEqual(Object.keys(entry), ['types', 'aot', 'import', 'default'], id)
      assert.ok(entry.aot && existsSync(join(root, entry.aot)), id)
      const variable = 'entry' + lines.length
      // A JS fallback can expose the same names. It cannot share the typed module's functions.
      const path = './node_modules/' + pkg.name + entry.aot.slice(1)
      identity.push(
        `import * as typed${variable} from '${path}'; assert.deepEqual(${variable}, typed${variable}, '${id}')`,
      )
      lines.push(
        `import * as ${variable} from '${id}'; console.log('${id}', JSON.stringify(Object.keys(${variable}).sort()))`,
      )
    }
  }
  const source = lines.join('\n') + '\n' + readFileSync('scripts/aot-probe.ts.txt', 'utf8')
  writeFileSync(join(dir, 'probe.ts'), source)
  const options = { cwd: dir, encoding: 'utf8' as const, maxBuffer: 32 * 1024 * 1024 }
  const expected = execFileSync(process.execPath, ['probe.ts'], options)
  writeFileSync(join(dir, 'probe.ts'), source + '\n' + identity.join('\n'))
  const bun = process.env.BUN_BIN ?? 'bun'
  execFileSync(bun, ['check', '--aot', 'probe.ts'], options)
  execFileSync(
    bun,
    ['build', 'probe.ts', '--compile', '--aot', '--explain', '--outfile', 'probe'],
    options,
  )
  assert.equal(execFileSync(join(dir, 'probe'), [], options), expected)
  console.log(`Checked ${lines.length} packed AOT entries across ${packages.length} packages.`)
}
