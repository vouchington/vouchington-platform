const MAX_META_TAG_CHARS = 16 * 1024
const OUTPUT_BATCH_CHARS = 16 * 1024

export type NonceRewriteOptions = {
  /**
   * `<meta name="…">` tags removed from the rewritten HTML, for example trace-context tags that
   * belong to the cache-fill request rather than the client that receives the cached bytes.
   */
  stripMetaNames?: readonly string[]
}

export type NonceRewriter = {
  write: (chunk: Uint8Array) => void
  /** Emits everything held back; the document is complete. */
  end: () => void
  /**
   * Emits the unfinished batch after the source failed. Partial matches are dropped, because a cut
   * placeholder nonce or stripped meta tag must not reach the reader.
   */
  fail: () => void
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/** Rewrites HTML chunks, passing batched output to `emit`. */
export function createNonceRewriter(
  placeholderNonce: string,
  realNonce: string,
  options: NonceRewriteOptions,
  emit: (output: Uint8Array) => void,
): NonceRewriter {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const names = options.stripMetaNames ?? []
  const metaTag =
    names.length === 0
      ? undefined
      : new RegExp(`^<meta\\s+name="(?:${names.map(escapeRegExp).join('|')})"[^>]*>$`, 'iu')
  let nonceCandidate = ''
  let metaCandidate = ''
  let outputBuffer = ''

  const flushOutput = () => {
    if (!outputBuffer) return
    emit(encoder.encode(outputBuffer))
    outputBuffer = ''
  }
  const appendOutput = (output: string) => {
    outputBuffer += output
    if (outputBuffer.length >= OUTPUT_BATCH_CHARS) flushOutput()
  }
  const appendMetaFiltered = (text: string) => {
    for (const char of text) {
      if (!metaTag) {
        appendOutput(char)
      } else if (!metaCandidate) {
        if (char === '<') metaCandidate = char
        else appendOutput(char)
      } else {
        metaCandidate += char
        const lower = metaCandidate.toLowerCase()
        if ('<meta'.startsWith(lower)) continue
        if (!lower.startsWith('<meta') || metaCandidate.length > MAX_META_TAG_CHARS) {
          appendOutput(metaCandidate)
          metaCandidate = ''
        } else if (char === '>') {
          if (!metaTag.test(metaCandidate)) appendOutput(metaCandidate)
          metaCandidate = ''
        }
      }
    }
  }
  const longestPlaceholderPrefix = (value: string): number => {
    const max = Math.min(value.length, placeholderNonce.length - 1)
    for (let length = max; length > 0; length -= 1) {
      if (value.endsWith(placeholderNonce.slice(0, length))) return length
    }
    return 0
  }
  const appendNonceRewritten = (text: string) => {
    for (const char of text) {
      const candidate = nonceCandidate + char
      if (candidate === placeholderNonce) {
        appendMetaFiltered(realNonce)
        nonceCandidate = ''
        continue
      }
      const prefixLength = longestPlaceholderPrefix(candidate)
      appendMetaFiltered(candidate.slice(0, candidate.length - prefixLength))
      nonceCandidate = candidate.slice(candidate.length - prefixLength)
    }
  }

  return {
    write(chunk) {
      appendNonceRewritten(decoder.decode(chunk, { stream: true }))
    },
    end() {
      appendNonceRewritten(decoder.decode())
      appendMetaFiltered(nonceCandidate)
      appendOutput(metaCandidate)
      flushOutput()
    },
    fail: flushOutput,
  }
}
