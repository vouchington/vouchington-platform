import { existsSync, globSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Preserve the module graph. Bundling each entry separately would duplicate classes and
// registries, and Bun --dts can omit the entire typed bundle on a declaration diagnostic.
function buildAot(directory: string): Set<string> {
  const dist = join(directory, 'dist')
  const outputs = new Set<string>()
  // tsc leaves old outputs behind after a rename. Remove each orphan independently,
  // including declarations and typed sources whose JavaScript is already gone.
  for (const file of globSync('**/*.{mjs,d.mts,aot.ts}', { cwd: dist })) {
    const stem = file.replace(/\.(?:mjs|d\.mts|aot\.ts)$/, '')
    const sourcePath = join(directory, 'src', stem + '.mts')
    if (!existsSync(sourcePath)) {
      unlinkSync(join(dist, file))
      continue
    }
    if (!file.endsWith('.mjs')) continue
    const source = readFileSync(sourcePath, 'utf8')
    // Only rewrite relative module specifiers. Consumers resolve bare package imports.
    const typed = source.replace(
      /((?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]\.{1,2}\/[^'"\n]+)\.m[jt]s(?=['"])/g,
      '$1.aot.ts',
    )
    const output = join(dist, stem + '.aot.ts')
    writeFileSync(output, typed)
    outputs.add(output)
  }
  return outputs
}

let generated = 0
for (const path of globSync('packages/*/package.json')) {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
    exports: Record<string, { aot?: string }>
  }
  const entries = Object.values(manifest.exports).filter((entry) => entry.aot)
  if (!entries.length) continue
  const directory = dirname(path)
  const outputs = buildAot(directory)
  if (!outputs.size) throw new Error(`No AOT modules generated for ${directory}`)
  for (const { aot } of entries) {
    if (aot && !outputs.has(join(directory, aot)))
      throw new Error(`Missing AOT export ${directory}/${aot}`)
  }
  generated += outputs.size
}
if (!generated) throw new Error('No AOT modules generated')
