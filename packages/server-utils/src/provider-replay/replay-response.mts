import { onAbort } from './abort-listeners.mts'
import type { RecordedResponse } from './recorded-response.mts'

/**
 * Builds the `Response` an SDK reads. The body streams in `chunkBytes` pieces (default: one), so a
 * small value proves the consumer does not depend on events arriving aligned to chunk boundaries.
 * When the request's `signal` aborts while the body is being read, the stream errors with the
 * signal's reason, as a real transport does.
 */
export function toReplayResponse(
  recorded: RecordedResponse,
  chunkBytes?: number,
  signal?: AbortSignal | null,
  method?: string,
): Response {
  return replayResponseForRequest(recorded, chunkBytes, { signal, method })
}

export function replayResponseForRequest(
  recorded: RecordedResponse,
  chunkBytes: number | undefined,
  request: { signal: AbortSignal | null | undefined; method: string | undefined },
): Response {
  const size = chunkBytes ?? Math.max(recorded.body.length, 1)
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new RangeError(`chunkBytes must be a positive integer, received ${chunkBytes}`)
  }
  let offset = 0
  let detach!: () => void
  const body =
    request.method === 'HEAD' || [204, 205, 304].includes(recorded.status)
      ? null
      : new ReadableStream<Uint8Array>({
          start(controller) {
            detach = onAbort(request.signal, () => controller.error(request.signal?.reason))
          },
          pull(controller) {
            // Keep the Request alive so undici continues forwarding caller aborts after GC.
            const { signal } = request
            if (signal?.aborted) {
              detach()
              return controller.error(signal.reason)
            }
            if (offset >= recorded.body.length) {
              detach()
              return controller.close()
            }
            controller.enqueue(Uint8Array.from(recorded.body.subarray(offset, offset + size)))
            offset += size
          },
          cancel: () => detach(),
        })
  return new Response(body, {
    status: recorded.status,
    statusText: recorded.statusText,
    headers: recorded.headers,
  })
}
