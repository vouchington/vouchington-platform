import { parseRetryAfter, readHeader } from '../providers/http.mts'
import { isOpenAIFlexResourceUnavailableError } from './classify.mts'

const DEFAULT_MAX_RETRIES = 2
const INITIAL_RETRY_DELAY_MS = 500
const MAX_RETRY_DELAY_MS = 8_000

export interface OpenAIResponseAttempt {
  /** Counts physical requests from 1, and includes `priorAttempts`. */
  attempt: number
  requestStartedAt: Date
}

export interface OpenAIResponseRetryHooks {
  /** Physical requests already made for the same logical one, such as before a flex fallback. */
  priorAttempts?: number
  /**
   * Awaited before every physical request, retries included. A rejection prevents that request, so a
   * spend cap can be checked here.
   */
  beforeAttempt?: ((attempt: OpenAIResponseAttempt) => Promise<void>) | undefined
}

export interface OpenAICompatibleRequestOptions {
  /** Retries after the first request. Defaults to 2. */
  maxRetries?: number | undefined
  signal?: AbortSignal | null | undefined
}

/**
 * Creates a response, and retries only when no flex capacity was available: OpenAI never bills that
 * rejection, so a retry cannot pay twice. Every other error is thrown at once. The wait follows
 * `Retry-After`, up to 8 seconds, or else grows from half a second.
 *
 * `createResponse` receives the options with `maxRetries: 0`, and must pass them to the SDK. A retry
 * inside the SDK would send a request that `beforeAttempt` never saw.
 */
export async function createOpenAICompatibleResponseWithRetries<
  Params,
  Options extends OpenAICompatibleRequestOptions,
  Stream,
>(
  createResponse: (params: Params, options: Options & { maxRetries: number }) => Promise<Stream>,
  params: Params,
  options?: Options,
  { priorAttempts = 0, beforeAttempt }: OpenAIResponseRetryHooks = {},
): Promise<{ stream: Stream; requestStartedAt: Date }> {
  const maxRetries = options?.maxRetries ?? DEFAULT_MAX_RETRIES
  const signal = options?.signal
  const requestOptions = { ...options, maxRetries: 0 } as Options & { maxRetries: number }
  for (let attempt = 1; ; attempt += 1) {
    signal?.throwIfAborted()
    const requestStartedAt = new Date()
    // oxlint-disable-next-line no-await-in-loop -- the check belongs to the request that follows it
    await beforeAttempt?.({ attempt: priorAttempts + attempt, requestStartedAt })
    signal?.throwIfAborted()
    try {
      // oxlint-disable-next-line no-await-in-loop -- a retry starts only once this request has failed
      return { stream: await createResponse(params, requestOptions), requestStartedAt }
    } catch (error) {
      if (attempt > maxRetries || !isOpenAIFlexResourceUnavailableError(error)) throw error
      // oxlint-disable-next-line no-await-in-loop -- waits between requests
      await waitUnlessAborted(getRetryDelayMs(error, attempt), signal)
    }
  }
}

function getRetryDelayMs(error: unknown, attempt: number): number {
  const { headers } = error as { headers?: unknown }
  const retryAfterMs = readHeader(headers, 'retry-after-ms')?.trim()
  const requested =
    retryAfterMs && /^\d+(\.\d+)?$/.test(retryAfterMs)
      ? Number(retryAfterMs)
      : parseRetryAfter(readHeader(headers, 'retry-after'))
  if (requested !== null) return Math.min(requested, MAX_RETRY_DELAY_MS)
  const backoff = Math.min(INITIAL_RETRY_DELAY_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS)
  return Math.floor(backoff * (0.75 + Math.random() * 0.25))
}

/** Ends early when the signal aborts. The caller checks the signal, and throws its reason. */
function waitUnlessAborted(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal?.addEventListener('abort', finish)
  })
}
