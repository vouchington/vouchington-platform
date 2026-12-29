import { createNonceRewriter, type NonceRewriteOptions } from './nonce-rewriter.mts'

export type { NonceRewriteOptions } from './nonce-rewriter.mts'

const STALE_AFTER_REWRITE = [
  'content-encoding',
  'content-length',
  'etag',
  'content-md5',
  'digest',
  'content-digest',
]

/**
 * Streams an HTML response, replacing a cache placeholder nonce with a per-request nonce. Bounded
 * tails keep replacements correct across chunk boundaries without buffering the document.
 * When the source fails, the reader gets the text received before the failure, then the same error.
 * The `content-security-policy` header is the caller's to rebuild with the real nonce.
 */
export function rewritePlaceholderNonce(
  response: Response,
  placeholderNonce: string,
  realNonce: string,
  options: NonceRewriteOptions = {},
): Response {
  if (!response.body || !placeholderNonce || placeholderNonce === realNonce) return response
  const headers = new Headers(response.headers)
  // A byte transform cannot keep the wire length, encoding, or validators of the cached bytes.
  for (const name of STALE_AFTER_REWRITE) headers.delete(name)
  return new Response(rewriteBody(response.body, placeholderNonce, realNonce, options), {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

// Not a `pipeThrough`: a source error aborts a transform and discards its unread output.
function rewriteBody(
  body: ReadableStream<Uint8Array>,
  placeholderNonce: string,
  realNonce: string,
  options: NonceRewriteOptions,
): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  const ready: Uint8Array[] = []
  const rewriter = createNonceRewriter(placeholderNonce, realNonce, options, (output) => {
    ready.push(output)
  })
  let settle: ((controller: ReadableStreamDefaultController<Uint8Array>) => void) | undefined

  const readSource = async () => {
    try {
      const { done, value } = await reader.read()
      if (!done) {
        rewriter.write(value)
        return
      }
      rewriter.end()
      settle = (controller) => controller.close()
    } catch (error) {
      rewriter.fail()
      settle = (controller) => controller.error(error)
    }
  }

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        while (ready.length === 0 && !settle) await readSource()
        const output = ready.shift()
        if (output) controller.enqueue(output)
        else settle?.(controller)
      },
      cancel: (reason) => reader.cancel(reason),
    },
    // Erroring a stream discards its queue, so produce one chunk per read and never queue ahead.
    { highWaterMark: 0 },
  )
}

/**
 * The rewrite as a transform. When its source fails, `pipeThrough` discards text the transform still
 * holds; `rewritePlaceholderNonce` delivers it.
 */
export function createNonceRewriteStream(
  placeholderNonce: string,
  realNonce: string,
  options: NonceRewriteOptions = {},
): TransformStream<Uint8Array, Uint8Array> {
  let controller!: TransformStreamDefaultController<Uint8Array>
  const rewriter = createNonceRewriter(placeholderNonce, realNonce, options, (output) => {
    controller.enqueue(output)
  })
  return new TransformStream<Uint8Array, Uint8Array>({
    start(ctl) {
      controller = ctl
    },
    transform: (chunk) => rewriter.write(chunk),
    flush: () => rewriter.end(),
  })
}
