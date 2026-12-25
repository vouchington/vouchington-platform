import { APIError } from 'openai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createOpenAICompatibleResponseWithRetries,
  type OpenAICompatibleRequestOptions,
  type OpenAIResponseAttempt,
} from './index.mts'

const PARAMS = { model: 'gpt-test' }
const NOW = new Date('2026-10-05T23:59:40.000Z')

function flexUnavailable(headers?: Record<string, string>) {
  const body = { code: 'resource_unavailable' }
  return new APIError(429, body, 'resource unavailable', headers && new Headers(headers))
}

type Send = (params: object, options: OpenAICompatibleRequestOptions) => Promise<string>

describe('createOpenAICompatibleResponseWithRetries', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** Fails once with the error, and returns how long the retry waited. */
  async function measureWait(error: Error): Promise<number> {
    const start = Date.now()
    const send = vi.fn<Send>().mockRejectedValueOnce(error).mockResolvedValue('stream')
    const created = createOpenAICompatibleResponseWithRetries(send, PARAMS)
    await vi.runAllTimersAsync()
    const { requestStartedAt } = await created
    expect(send).toHaveBeenCalledTimes(2)
    return requestStartedAt.getTime() - start
  }

  it('turns off the retries of the SDK, and keeps the other options', async () => {
    const send = vi.fn<Send>(async () => 'stream')
    const { signal } = new AbortController()
    await expect(
      createOpenAICompatibleResponseWithRetries(send, PARAMS, { maxRetries: 3, signal }),
    ).resolves.toEqual({ stream: 'stream', requestStartedAt: NOW })
    expect(send).toHaveBeenCalledExactlyOnceWith(PARAMS, { maxRetries: 0, signal })
  })

  it.each([
    ['Retry-After-Ms', { 'retry-after-ms': '1500', 'retry-after': '3' }, 1_500],
    [
      'Retry-After when Retry-After-Ms is unusable',
      { 'retry-after-ms': '', 'retry-after': '3' },
      3_000,
    ],
    [
      'Retry-After as a date',
      { 'retry-after': new Date(NOW.getTime() + 2_000).toUTCString() },
      2_000,
    ],
    ['at most 8 seconds of Retry-After-Ms', { 'retry-after-ms': '60000' }, 8_000],
    ['at most 8 seconds of Retry-After', { 'retry-after': '120' }, 8_000],
  ])('waits for %s', async (_, headers, expected) => {
    await expect(measureWait(flexUnavailable(headers))).resolves.toBe(expected)
  })

  it('waits longer each time without a header, up to 8 seconds, with some variation', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(1)
    const startedAt: number[] = []
    const error = flexUnavailable()
    const created = createOpenAICompatibleResponseWithRetries(
      async () => {
        startedAt.push(Date.now() - NOW.getTime())
        throw error
      },
      PARAMS,
      { maxRetries: 6 },
    )
    const failure = expect(created).rejects.toBe(error)
    await vi.runAllTimersAsync()
    await failure
    const waits = startedAt.slice(1).map((time, index) => time - (startedAt[index] ?? 0))
    expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 8_000])

    random.mockReturnValue(0)
    await expect(measureWait(flexUnavailable())).resolves.toBe(375)
  })

  it('stops after two retries by default', async () => {
    const error = flexUnavailable({ 'retry-after-ms': '0' })
    const send = vi.fn<Send>(async () => Promise.reject(error))
    const failure = expect(createOpenAICompatibleResponseWithRetries(send, PARAMS)).rejects.toBe(
      error,
    )
    await vi.runAllTimersAsync()
    await failure
    expect(send).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['a rate limit', new APIError(429, { code: 'rate_limit_exceeded' }, 'slow down', undefined)],
    ['a server error, which may be billed', new APIError(500, {}, 'failed', undefined)],
    ['any other error', new TypeError('fetch failed')],
  ])('does not retry %s', async (_, error) => {
    const send = vi.fn<Send>(async () => Promise.reject(error))
    await expect(createOpenAICompatibleResponseWithRetries(send, PARAMS)).rejects.toBe(error)
    expect(send).toHaveBeenCalledOnce()
  })

  it('awaits the check before every request, and counts earlier attempts', async () => {
    const events: string[] = []
    const send = vi.fn<Send>(async () => {
      events.push('request')
      if (events.length < 4) throw flexUnavailable({ 'retry-after-ms': '100' })
      return 'stream'
    })
    const beforeAttempt = vi.fn<(attempt: OpenAIResponseAttempt) => Promise<void>>(async () => {
      await Promise.resolve()
      events.push('check')
    })
    const hooks = { priorAttempts: 2, beforeAttempt }
    const created = createOpenAICompatibleResponseWithRetries(send, PARAMS, undefined, hooks)
    await vi.runAllTimersAsync()
    const { requestStartedAt } = await created
    expect(events).toEqual(['check', 'request', 'check', 'request'])
    expect(beforeAttempt.mock.calls).toEqual([
      [{ attempt: 3, requestStartedAt: NOW }],
      [{ attempt: 4, requestStartedAt }],
    ])
  })

  it('sends nothing more once the check rejects', async () => {
    const overCap = new Error('spend cap reached')
    const send = vi.fn<Send>(async () => Promise.reject(flexUnavailable({ 'retry-after-ms': '0' })))
    const beforeAttempt = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(overCap)
    const created = createOpenAICompatibleResponseWithRetries(send, PARAMS, {}, { beforeAttempt })
    const failure = expect(created).rejects.toBe(overCap)
    await vi.runAllTimersAsync()
    await failure
    expect(send).toHaveBeenCalledOnce()
  })

  describe('when the signal aborts', () => {
    const reason = new Error('caller left')

    it('sends nothing before the first request or during its check', async () => {
      const send = vi.fn<Send>()
      const options = { signal: AbortSignal.abort(reason) }
      await expect(createOpenAICompatibleResponseWithRetries(send, PARAMS, options)).rejects.toBe(
        reason,
      )

      const controller = new AbortController()
      const beforeAttempt = async () => controller.abort(reason)
      await expect(
        createOpenAICompatibleResponseWithRetries(
          send,
          PARAMS,
          { signal: controller.signal },
          { beforeAttempt },
        ),
      ).rejects.toBe(reason)
      expect(send).not.toHaveBeenCalled()
    })

    it.each([
      ['during the request', 0],
      ['during the wait', 100],
    ])('stops at once %s', async (_, abortAfterMs) => {
      const controller = new AbortController()
      const send = vi.fn<Send>(async () => {
        if (abortAfterMs === 0) controller.abort(reason)
        else setTimeout(() => controller.abort(reason), abortAfterMs)
        throw flexUnavailable({ 'retry-after-ms': '5000' })
      })
      const { signal } = controller
      const failure = expect(
        createOpenAICompatibleResponseWithRetries(send, PARAMS, { signal }),
      ).rejects.toBe(reason)
      await vi.runAllTimersAsync()
      await failure
      expect(Date.now() - NOW.getTime()).toBe(abortAfterMs)
      expect(send).toHaveBeenCalledOnce()
    })
  })
})
