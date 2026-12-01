import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { arch } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  AwsEmulatorPackageError,
  type DownloadFetch,
  downloadPackage,
} from './emulator-download.mts'

const execFileAsync = promisify(execFile)

export type DebArch = 'amd64' | 'arm64'

export interface AwsEmulatorPackagePin {
  version: string
  /** SHA-256 hex digest of each architecture's .deb, recorded after verifying AWS's signature. */
  sha256: Record<DebArch, string>
}

export interface EnsureAwsEmulatorBinaryOptions {
  /** The pinned package; callers own the version bump and the recorded digests. */
  pin: AwsEmulatorPackagePin
  /** Directory the verified binary is cached in, one subdirectory per version and architecture. */
  cacheDir: string
  /** Defaults to the host architecture. */
  target?: DebArch
  /** Defaults to the global fetch; inject one that honors a proxy where the network requires it. */
  fetch?: DownloadFetch
  /** Package index. Defaults to the AWS download host. */
  baseUrl?: string
  /** Cancels the download and extraction, for example on test teardown. */
  signal?: AbortSignal
  /** Overall budget for every attempt plus extraction. Defaults to 180 000 ms. */
  deadlineMs?: number
  /** Download attempts, counting the first. Defaults to 3. */
  attempts?: number
  /** An attempt that receives no bytes for this long is aborted and retried. Defaults to 30 000 ms. */
  stallTimeoutMs?: number
  /** Delay before the second attempt, doubling after each. Defaults to 1 000 ms. */
  retryDelayMs?: number
}

export function debArch(): DebArch {
  const value = arch()
  if (value === 'x64') return 'amd64'
  if (value === 'arm64') return 'arm64'
  throw new Error(`The AWS Emulator ships no Linux package for ${value}`)
}

/** Downloads, digest-verifies and extracts the pinned binary once per cache directory. */
export async function ensureAwsEmulatorBinary(
  options: EnsureAwsEmulatorBinaryOptions,
): Promise<string> {
  const { pin, cacheDir } = options
  const target = options.target ?? debArch()
  const baseUrl =
    options.baseUrl ?? 'https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS'
  const dir = join(cacheDir, pin.version, target)
  const binary = join(dir, 'aws-emulator')
  if (existsSync(binary)) return binary

  await mkdir(dir, { recursive: true })
  const url = `${baseUrl}/aws-emulator_${pin.version}-1_${target}.deb`
  const staging = await mkdtemp(join(dir, 'staging-'))
  const deadline = new AbortController()
  const deadlineMs = options.deadlineMs ?? 180_000
  const timer = setTimeout(
    () => deadline.abort(new Error(`Exceeded ${deadlineMs} ms deadline`)),
    deadlineMs,
  )
  const caller = options.signal
  const signal = caller ? AbortSignal.any([caller, deadline.signal]) : deadline.signal
  const abortReason = (): 'aborted' | 'deadline' => (caller?.aborted ? 'aborted' : 'deadline')
  try {
    const deb = join(staging, 'aws-emulator.deb')
    await downloadPackage({
      url,
      dest: deb,
      expectedSha256: pin.sha256[target],
      fetch: options.fetch ?? fetch,
      signal,
      abortReason,
      attempts: options.attempts ?? 3,
      stallTimeoutMs: options.stallTimeoutMs ?? 30_000,
      retryDelayMs: options.retryDelayMs ?? 1_000,
    })

    // A .deb is an ar archive; the binary is the only file needed from its data tarball.
    try {
      await execFileAsync(
        'sh',
        [
          '-c',
          'ar p "$0" data.tar.xz | tar -xJf - -C "$1" ./opt/aws-emulator/bin/aws-emulator',
          deb,
          staging,
        ],
        { signal },
      )
    } catch (cause) {
      const reason = signal.aborted ? abortReason() : 'extract'
      throw new AwsEmulatorPackageError({ reason, url, attempts: 1, cause })
    }
    const extracted = join(staging, 'opt', 'aws-emulator', 'bin', 'aws-emulator')
    await chmod(extracted, 0o755)
    // Concurrent runs may race to this point; rename is atomic and either copy is identical.
    await rename(extracted, binary)
    return binary
  } finally {
    clearTimeout(timer)
    await rm(staging, { recursive: true, force: true })
  }
}
