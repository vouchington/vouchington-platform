import { execFileSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'

/**
 * Global setup of the `build` Vitest project: Vitest calls it once per run, before any test, and
 * only when a `*.build.test.mts` file is selected. It starts from no built files, so a stale `dist`
 * cannot hide a missing export.
 */
export default function buildPackages(): void {
  for (const directory of readdirSync('packages')) {
    rmSync(`packages/${directory}/dist`, { recursive: true, force: true })
  }
  const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  try {
    execFileSync(pnpm, ['run', 'build'], { encoding: 'utf8', stdio: 'pipe' })
  } catch (error) {
    // tsc reports its errors on stdout, which the thrown error's message leaves out.
    const { stdout } = error as { stdout: string }
    throw new Error(`Building the packages failed:\n${stdout}`, { cause: error })
  }
}
