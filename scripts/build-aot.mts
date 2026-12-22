import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Preserve the module graph. Bundling each entry separately would duplicate classes and
// registries, and Bun --dts can omit the entire typed bundle on a declaration diagnostic.
function buildAot(directory: string): void {
  for (const file of globSync('**/*.mjs', { cwd: join(directory, 'dist') })) {
    const stem = file.slice(0, -4)
    const source = readFileSync(join(directory, 'src', stem + '.mts'), 'utf8')
    // Only rewrite relative module specifiers. Consumers resolve bare package imports.
    const typed = source.replace(
      /((?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]\.{1,2}\/[^'"\n]+)\.m[jt]s(?=['"])/g,
      '$1.aot.ts',
    )
    writeFileSync(join(directory, 'dist', stem + '.aot.ts'), typed)
  }
}

if (import.meta.main) {
  for (const path of globSync('packages/*/package.json')) {
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    if (Object.values(manifest.exports as Record<string, object>).some((entry) => 'aot' in entry)) {
      buildAot(join(path, '..'))
    }
  }
}
