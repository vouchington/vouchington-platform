/** Runs `handler` once if `signal` aborts; the returned function detaches it. */
export function onAbort(signal: AbortSignal | null | undefined, handler: () => void): () => void {
  signal?.addEventListener('abort', handler, { once: true })
  return () => signal?.removeEventListener('abort', handler)
}

/** Reads the request body, rejecting with the signal's reason if it aborts before the body ends. */
export async function readUntilAborted(request: Request, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted()
  if (!request.body) return Buffer.alloc(0)
  const reader = request.body.getReader()
  const chunks: Buffer[] = []
  const detach = onAbort(signal, () => {
    // A producer's cleanup failure must not replace the original abort reason.
    void reader.cancel(signal.reason).catch(() => undefined)
  })
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- read chunks in wire order
      const result = await reader.read()
      signal.throwIfAborted()
      if (result.done) return Buffer.concat(chunks)
      chunks.push(Buffer.from(result.value))
    }
  } finally {
    detach()
    reader.releaseLock()
  }
}
