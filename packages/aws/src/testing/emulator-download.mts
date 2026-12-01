import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'

/**
 * Why preparing the emulator package failed; only `transport`, `stall` and retryable `http` are
 * retried. `filesystem` is a local disk failure: creating, writing, moving or removing a file.
 */
export type AwsEmulatorPackageFailure =
  | 'http'
  | 'transport'
  | 'stall'
  | 'no-body'
  | 'digest'
  | 'extract'
  | 'filesystem'
  | 'aborted'
  | 'deadline'

/** The one error `ensureAwsEmulatorBinary` rejects with; the underlying failure is its `cause`. */
export class AwsEmulatorPackageError extends Error {
  override readonly name = 'AwsEmulatorPackageError'
  readonly reason: AwsEmulatorPackageFailure
  readonly url: string
  readonly attempts: number
  readonly status: number | undefined

  constructor(init: {
    reason: AwsEmulatorPackageFailure
    url: string
    attempts: number
    status?: number
    cause?: unknown
  }) {
    const status = init.status === undefined ? '' : ` ${init.status}`
    super(
      `AWS Emulator package ${init.reason}${status} failure after ${init.attempts} attempt(s): ${init.url}`,
      { cause: init.cause },
    )
    this.reason = init.reason
    this.url = init.url
    this.attempts = init.attempts
    this.status = init.status
  }
}

export type DownloadFetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>

export interface DownloadPackageOptions {
  url: string
  dest: string
  expectedSha256: string
  fetch: DownloadFetch
  /** Aborts on the caller's signal or the overall deadline. */
  signal: AbortSignal
  /** Tells a caller abort apart from the deadline. */
  abortReason: () => AwsEmulatorPackageFailure
  attempts: number
  stallTimeoutMs: number
  retryDelayMs: number
}

interface Failure {
  reason: AwsEmulatorPackageFailure
  retryable: boolean
  status?: number
  cause?: unknown
}

const RETRYABLE_STATUS = new Set([408, 429])

/**
 * Downloads `url` to `dest` and checks its SHA-256, retrying only transient failures. Resolves
 * with the number of attempts it took.
 */
export async function downloadPackage(options: DownloadPackageOptions): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    const failure = await downloadOnce(options)
    if (!failure) return attempt
    if (!failure.retryable || attempt >= options.attempts) {
      throw new AwsEmulatorPackageError({ ...failure, url: options.url, attempts: attempt })
    }
    try {
      await delay(options.retryDelayMs * 2 ** (attempt - 1), undefined, { signal: options.signal })
    } catch (cause) {
      const reason = options.abortReason()
      throw new AwsEmulatorPackageError({ reason, url: options.url, attempts: attempt, cause })
    }
  }
}

async function downloadOnce(options: DownloadPackageOptions): Promise<Failure | undefined> {
  const stall = new AbortController()
  const signal = AbortSignal.any([options.signal, stall.signal])
  let timer: NodeJS.Timeout | undefined
  let firstFailure: { side: 'source' | 'file'; error: unknown } | undefined
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(
      () => stall.abort(new Error(`No bytes for ${options.stallTimeoutMs} ms`)),
      options.stallTimeoutMs,
    )
  }
  const hash = createHash('sha256')
  const watchdog = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      arm()
      hash.update(chunk)
      callback(null, chunk)
    },
  })
  arm()
  try {
    const response = await options.fetch(options.url, { signal })
    if (!response.ok) {
      await response.body?.cancel()
      const { status } = response
      const retryable = status >= 500 || RETRYABLE_STATUS.has(status)
      return { reason: 'http', retryable, status }
    }
    if (!response.body) return { reason: 'no-body', retryable: false, status: response.status }
    const source = Readable.fromWeb(response.body)
    const file = createWriteStream(options.dest)
    // pipeline destroys every stream with the first error, and the destroyed stream may then report
    // its own error, so only the first one says where the failure started. A failed local write is
    // not worth another download.
    source.once('error', (error) => (firstFailure ??= { side: 'source', error }))
    file.once('error', (error) => (firstFailure ??= { side: 'file', error }))
    await pipeline(source, watchdog, file, { signal })
  } catch (cause) {
    if (options.signal.aborted) return { reason: options.abortReason(), retryable: false, cause }
    if (stall.signal.aborted)
      return { reason: 'stall', retryable: true, cause: stall.signal.reason }
    if (firstFailure?.side === 'file') {
      return { reason: 'filesystem', retryable: false, cause: firstFailure.error }
    }
    return { reason: 'transport', retryable: true, cause }
  } finally {
    clearTimeout(timer)
  }
  const digest = hash.digest('hex')
  if (digest === options.expectedSha256) return undefined
  const cause = new Error(`Digest ${digest} does not match pinned ${options.expectedSha256}`)
  return { reason: 'digest', retryable: false, cause }
}
