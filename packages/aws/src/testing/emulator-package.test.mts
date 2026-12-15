import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  arch: 'x64',
  execCalls: [] as string[][],
  extract: 'ok' as 'ok' | 'fail' | 'hang',
  execOptions: [] as unknown[],
  rmFails: false,
  exit: undefined as ((code: number | null, signal?: string | null) => void) | undefined,
}))

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  arch: () => state.arch,
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rm: (...args: Parameters<typeof actual.rm>) =>
      state.rmFails ? Promise.reject(new Error('EBUSY: rm')) : actual.rm(...args),
  }
})
vi.mock('node:child_process', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    spawn: (command: string, args: string[], options: unknown) => {
      state.execCalls.push([command, ...args])
      state.execOptions.push(options)
      const child = Object.assign(new EventEmitter(), { pid: 4242, stderr: new EventEmitter() })
      const close = (code: number | null, signal: string | null = null) =>
        child.emit('close', code, signal)
      if (state.extract === 'fail') {
        queueMicrotask(() => {
          child.stderr.emit('data', Buffer.from('tar: bad archive\n'))
          close(2)
        })
      } else if (state.extract === 'hang') state.exit = close
      else {
        // args are `-c script deb staging`; emulate the extraction into staging.
        const staging = args[3]!
        void mkdir(join(staging, 'opt', 'aws-emulator', 'bin'), { recursive: true })
          .then(() => writeFile(join(staging, 'opt', 'aws-emulator', 'bin', 'aws-emulator'), 'bin'))
          .then(() => close(0))
      }
      return child
    },
  }
})

const { debArch, ensureAwsEmulatorBinary } = await import('./emulator-package.mts')
const { AwsEmulatorPackageError, downloadPackage } = await import('./emulator-download.mts')

const payload = Buffer.from('deb-bytes')
const digest = createHash('sha256').update(payload).digest('hex')
const pin = { version: '1.2.3', sha256: { amd64: digest, arm64: digest } }

let cacheDir: string
beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'emulator-package-'))
  state.execCalls = []
  state.extract = 'ok'
  state.execOptions = []
  state.exit = undefined
  state.rmFails = false
})
afterEach(() => rm(cacheDir, { recursive: true, force: true }))

const ok = () =>
  vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(payload))

type Step = 'ok' | 'hang' | 'stall' | 'stall-now' | 'throw' | 'reset' | number
/** Answers each call with the next step; the last step repeats. */
const scripted = (...steps: Step[]) =>
  vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
    const step = steps.length > 1 ? steps.shift()! : steps[0]!
    if (step === 'ok') return new Response(payload)
    if (step === 'throw') throw new TypeError('fetch failed')
    if (step === 'stall') return new Response(new ReadableStream())
    if (step === 'stall-now') {
      // Fires the armed stall timer on the faked clock, so no real time decides the outcome.
      vi.advanceTimersByTime(60_000)
      return new Response(new ReadableStream())
    }
    if (step === 'reset') {
      return new Response(
        new ReadableStream({
          start: (controller) => controller.error(new TypeError('terminated')),
        }),
      )
    }
    if (step === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
      })
    }
    return new Response('error', { status: step })
  })

const fast = { retryDelayMs: 1, stallTimeoutMs: 20 }

async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (cause: unknown) => cause,
  )
  expect(error).toBeInstanceOf(AwsEmulatorPackageError)
  return error as InstanceType<typeof AwsEmulatorPackageError>
}

describe('debArch', () => {
  it('maps node architectures to Debian architectures', () => {
    state.arch = 'x64'
    expect(debArch()).toBe('amd64')
    state.arch = 'arm64'
    expect(debArch()).toBe('arm64')
    state.arch = 'ia32'
    expect(() => debArch()).toThrow('ships no Linux package for ia32')
    state.arch = 'x64'
  })
})

describe('ensureAwsEmulatorBinary', () => {
  it('downloads, verifies and extracts once, then serves the cache', async () => {
    const fetchMock = ok()
    const options = { pin, cacheDir, fetch: fetchMock, baseUrl: 'https://example.test/pkg' }
    const binary = await ensureAwsEmulatorBinary(options)
    expect(binary).toBe(join(cacheDir, '1.2.3', 'amd64', 'aws-emulator'))
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://example.test/pkg/aws-emulator_1.2.3-1_amd64.deb',
    )
    expect(state.execCalls).toHaveLength(1)
    expect(await readdir(join(cacheDir, '1.2.3', 'amd64'))).toEqual(['aws-emulator'])
    expect(await ensureAwsEmulatorBinary(options)).toBe(binary)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('defaults to the global fetch, the AWS download host and the host architecture', async () => {
    state.arch = 'arm64'
    const globalFetch = ok()
    vi.stubGlobal('fetch', globalFetch)
    const binary = await ensureAwsEmulatorBinary({ pin, cacheDir })
    expect(binary).toContain(join('1.2.3', 'arm64'))
    expect(globalFetch.mock.calls[0]?.[0]).toBe(
      'https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/aws-emulator_1.2.3-1_arm64.deb',
    )
    vi.unstubAllGlobals()
    state.arch = 'x64'
  })

  it.each([500, 503, 408, 429])('retries HTTP %i, then succeeds', async (status) => {
    const fetchMock = scripted(status, 'ok')
    await ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: fetchMock })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries transport errors and stalls, then succeeds', async () => {
    // Only the stall timer runs on the fake clock; the retry delay uses node:timers/promises.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const fetchMock = scripted('throw', 'reset', 'stall-now', 'ok')
      await ensureAwsEmulatorBinary({
        ...fast,
        pin,
        cacheDir,
        fetch: fetchMock,
        attempts: 4,
        stallTimeoutMs: 60_000,
      })
      expect(fetchMock).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up after the last attempt with the URL, status and cause', async () => {
    const fetchMock = scripted(503)
    const error = await failure(
      ensureAwsEmulatorBinary({
        ...fast,
        pin,
        cacheDir,
        fetch: fetchMock,
        attempts: 2,
        baseUrl: 'https://example.test/pkg',
      }),
    )
    expect(error).toMatchObject({
      reason: 'http',
      status: 503,
      attempts: 2,
      url: 'https://example.test/pkg/aws-emulator_1.2.3-1_amd64.deb',
    })
    expect(error.message).toContain('https://example.test/pkg/aws-emulator_1.2.3-1_amd64.deb')
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const stalled = await failure(
      ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: scripted('stall'), attempts: 1 }),
    )
    expect(stalled).toMatchObject({ reason: 'stall', attempts: 1 })
    expect(stalled.cause).toEqual(new Error('No bytes for 20 ms'))
    const transport = await failure(
      ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: scripted('throw'), attempts: 1 }),
    )
    expect(transport).toMatchObject({ reason: 'transport', cause: new TypeError('fetch failed') })
  })

  it('never retries another 4xx or a bodiless response', async () => {
    const notFound = scripted(404, 'ok')
    const error = await failure(
      ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: notFound }),
    )
    expect(error).toMatchObject({ reason: 'http', status: 404, attempts: 1 })
    expect(notFound).toHaveBeenCalledOnce()

    const bodiless = vi.fn(async () => new Response(null, { status: 200 }))
    const empty = await failure(
      ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: bodiless }),
    )
    expect(empty).toMatchObject({ reason: 'no-body', status: 200, attempts: 1 })
    expect(bodiless).toHaveBeenCalledOnce()
  })

  it('never retries a digest mismatch and removes the staging directory', async () => {
    const bad = { version: '9.9.9', sha256: { amd64: 'f'.repeat(64), arm64: 'f'.repeat(64) } }
    const fetchMock = ok()
    const error = await failure(
      ensureAwsEmulatorBinary({ ...fast, pin: bad, cacheDir, fetch: fetchMock, target: 'amd64' }),
    )
    expect(error).toMatchObject({ reason: 'digest', attempts: 1 })
    expect(String((error.cause as Error).message)).toContain('does not match pinned')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(existsSync(join(cacheDir, '9.9.9', 'amd64', 'aws-emulator'))).toBe(false)
    expect(await readdir(join(cacheDir, '9.9.9', 'amd64'))).toEqual([])
  })

  it('stops at once when the caller aborts during a download', async () => {
    const controller = new AbortController()
    const fetchMock = scripted('hang')
    const pending = ensureAwsEmulatorBinary({
      ...fast,
      pin,
      cacheDir,
      fetch: fetchMock,
      stallTimeoutMs: 60_000,
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    controller.abort(new Error('teardown'))
    const error = await failure(pending)
    expect(error).toMatchObject({ reason: 'aborted', attempts: 1, cause: new Error('teardown') })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(await readdir(join(cacheDir, '1.2.3', 'amd64'))).toEqual([])
  })

  it('stops at once when the caller aborts between attempts', async () => {
    const controller = new AbortController()
    const fetchMock = scripted(503, 'ok')
    const pending = ensureAwsEmulatorBinary({
      ...fast,
      pin,
      cacheDir,
      fetch: fetchMock,
      retryDelayMs: 60_000,
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    controller.abort()
    expect(await failure(pending)).toMatchObject({ reason: 'aborted', attempts: 1 })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('reports the overall deadline separately from a caller abort', async () => {
    const fetchMock = scripted('hang')
    const error = await failure(
      ensureAwsEmulatorBinary({
        ...fast,
        pin,
        cacheDir,
        fetch: fetchMock,
        stallTimeoutMs: 60_000,
        deadlineMs: 20,
        signal: new AbortController().signal,
      }),
    )
    expect(error).toMatchObject({ reason: 'deadline', cause: new Error('Exceeded 20 ms deadline') })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('wraps extraction failures and aborts during extraction', async () => {
    state.extract = 'fail'
    const failed = await failure(ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: ok() }))
    expect(failed).toMatchObject({
      reason: 'extract',
      cause: new Error('Extraction exited with 2: tar: bad archive'),
    })

    state.extract = 'hang'
    const killed: unknown[][] = []
    const kill = vi.spyOn(process, 'kill').mockImplementation((...args: unknown[]) => {
      killed.push(args)
      if (killed.length === 2) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
      state.exit?.(null, 'SIGKILL')
      return true
    })
    for (const expectedKills of [1, 2]) {
      const controller = new AbortController()
      const pending = ensureAwsEmulatorBinary({
        ...fast,
        pin,
        cacheDir,
        fetch: ok(),
        signal: controller.signal,
      })
      await vi.waitFor(() => expect(state.exit).toBeDefined())
      controller.abort()
      expect(killed).toHaveLength(expectedKills)
      // The group already exited when kill threw; its close event still settles the call.
      if (expectedKills === 2) state.exit!(null, 'SIGTERM')
      expect(await failure(pending)).toMatchObject({ reason: 'aborted' })
      expect(await readdir(join(cacheDir, '1.2.3', 'amd64'))).toEqual([])
      state.exit = undefined
    }
    // The whole process group (sh, ar and tar) is killed, not only sh.
    expect(killed[0]).toEqual([-4242, 'SIGKILL'])
    expect(state.execOptions.at(-1)).toMatchObject({ detached: true })
    kill.mockRestore()
  })

  it.each([
    ['a finished body', () => new Response(payload)],
    [
      'a body still streaming',
      () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(new Uint8Array(payload)),
          }),
        ),
    ],
  ])('never retries a local write failure with %s', async (_label, respond) => {
    const fetchMock = vi.fn(async () => respond())
    const error = await failure(
      downloadPackage({
        url: 'https://example.test/pkg.deb',
        dest: join(cacheDir, 'missing-dir', 'pkg.deb'),
        expectedSha256: digest,
        fetch: fetchMock,
        signal: new AbortController().signal,
        abortReason: () => 'aborted',
        attempts: 3,
        stallTimeoutMs: 60_000,
        retryDelayMs: 1,
      }),
    )
    expect(error).toMatchObject({ reason: 'filesystem', attempts: 1 })
    expect((error.cause as NodeJS.ErrnoException).code).toBe('ENOENT')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('wraps filesystem failures outside the download', async () => {
    const file = join(cacheDir, 'not-a-dir')
    await writeFile(file, '')
    const error = await failure(
      ensureAwsEmulatorBinary({ ...fast, pin, cacheDir: file, fetch: ok() }),
    )
    expect(error).toMatchObject({ reason: 'filesystem', attempts: 0 })
    expect((error.cause as NodeJS.ErrnoException).code).toBe('ENOTDIR')
  })

  it('reports a cleanup failure only when nothing else failed', async () => {
    state.rmFails = true
    const cleanup = await failure(ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: ok() }))
    expect(cleanup).toMatchObject({
      reason: 'filesystem',
      attempts: 1,
      cause: new Error('EBUSY: rm'),
    })

    const notFound = await failure(
      ensureAwsEmulatorBinary({
        ...fast,
        pin,
        cacheDir: join(cacheDir, 'b'),
        fetch: scripted(404),
      }),
    )
    expect(notFound).toMatchObject({ reason: 'http', status: 404 })
    state.rmFails = false
  })

  it('keeps the download attempt count when extraction then fails', async () => {
    state.extract = 'fail'
    const error = await failure(
      ensureAwsEmulatorBinary({ ...fast, pin, cacheDir, fetch: scripted(503, 'ok') }),
    )
    expect(error).toMatchObject({ reason: 'extract', attempts: 2 })
  })

  it('reports the deadline when it fires before a later caller abort', async () => {
    state.extract = 'hang'
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    const controller = new AbortController()
    const pending = ensureAwsEmulatorBinary({
      ...fast,
      pin,
      cacheDir,
      fetch: ok(),
      deadlineMs: 50,
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL'))
    controller.abort(new Error('teardown'))
    state.exit!(null, 'SIGKILL')
    expect(await failure(pending)).toMatchObject({ reason: 'deadline' })
    kill.mockRestore()
  })
})
