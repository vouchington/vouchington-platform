import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'build-aot-'))
  const pkg = join(cwd, 'packages/example')
  const dist = join(pkg, 'dist')
  mkdirSync(dist, { recursive: true })
  mkdirSync(join(pkg, 'src'))
  writeFileSync(
    join(pkg, 'package.json'),
    JSON.stringify({ exports: { '.': { aot: './dist/current.aot.ts' } } }),
  )
  return {
    pkg,
    dist,
    run: () =>
      spawnSync(process.execPath, [resolve('scripts/build-aot.mts')], { cwd, encoding: 'utf8' }),
    [Symbol.dispose]() {
      rmSync(cwd, { recursive: true, force: true })
    },
  }
}

it('removes renamed outputs and detached artifacts without changing live JS or declarations', () => {
  using app = fixture()
  writeFileSync(join(app.pkg, 'src/current.mts'), 'export const id: number = 1')
  for (const name of [
    'old.mjs',
    'old.d.mts',
    'old.aot.ts',
    'detached.aot.ts',
    'current.mjs',
    'current.d.mts',
  ]) {
    writeFileSync(join(app.dist, name), name)
  }
  const result = app.run()
  expect(result.status, result.stderr).toBe(0)
  expect(readdirSync(app.dist).sort()).toEqual(['current.aot.ts', 'current.d.mts', 'current.mjs'])
  expect(readFileSync(join(app.dist, 'current.aot.ts'), 'utf8')).toBe('export const id: number = 1')
  for (const name of ['current.mjs', 'current.d.mts'])
    expect(readFileSync(join(app.dist, name), 'utf8')).toBe(name)
})

it('fails when no typed modules were emitted', () => {
  using app = fixture()
  const result = app.run()
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('No AOT modules generated')
})
