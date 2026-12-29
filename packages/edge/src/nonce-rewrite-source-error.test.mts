import { describe, expect, it, vi } from 'vitest'
import {
  createNonceRewriteStream,
  rewritePlaceholderNonce,
  type NonceRewriteOptions,
} from './nonce-rewrite.mts'

const PLACEHOLDER = 'PLACEHOLDER-NONCE-0123456789abcdef'
const REAL = 'real-nonce'
const encoder = new TextEncoder()

/** A source that hands over each chunk when asked, then fails. */
function failingReader(chunks: string[], failure: Error, options?: NonceRewriteOptions) {
  const pending = [...chunks]
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = pending.shift()
      if (chunk === undefined) controller.error(failure)
      else controller.enqueue(encoder.encode(chunk))
    },
  })
  const { body } = rewritePlaceholderNonce(new Response(source), PLACEHOLDER, REAL, options)
  return body!.getReader()
}

async function readUntilError(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  beforeRead: () => Promise<void> = async () => {},
): Promise<{ text: string; error: unknown }> {
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    await beforeRead()
    try {
      const { done, value } = await reader.read()
      if (done) return { text, error: undefined }
      text += decoder.decode(value, { stream: true })
    } catch (error) {
      return { text, error }
    }
  }
}

describe('rewritePlaceholderNonce when the source fails', () => {
  const failure = new Error('origin reset')

  it.each([
    ['shorter than one batch', 2],
    ['with an unfinished batch', 15],
  ])('delivers a prefix %s, then the same error', async (_name, count) => {
    const chunks = Array.from({ length: count }, () => 'x'.repeat(4096))
    const { text, error } = await readUntilError(failingReader(chunks, failure))
    expect(text).toBe(chunks.join(''))
    expect(error).toBe(failure)
  })

  it('delivers every batch to a reader slower than the source', async () => {
    // One chunk that fills several batches, so output is waiting when the source fails.
    const chunks = ['x'.repeat(60_000), 'tail']
    const idle = () => new Promise<void>((resolve) => setImmediate(resolve))
    const { text, error } = await readUntilError(failingReader(chunks, failure), idle)
    expect(text).toBe(chunks.join(''))
    expect(error).toBe(failure)
  })

  it('delivers every batch to reads queued before the source fails', async () => {
    const reader = failingReader(['x'.repeat(40_000)], failure)
    const reads = await Promise.allSettled([1, 2, 3, 4].map(() => reader.read()))
    const sizes = reads.map((read) =>
      read.status === 'fulfilled' ? read.value.value?.byteLength : read.reason,
    )
    expect(sizes).toEqual([16_384, 16_384, 7232, failure])
  })

  it('drops a cut placeholder nonce', async () => {
    const reader = failingReader([`<a nonce="${PLACEHOLDER.slice(0, 20)}`], failure)
    expect(await readUntilError(reader)).toEqual({ text: '<a nonce="', error: failure })
  })

  it('drops a cut meta tag', async () => {
    const chunks = ['<title>t</title><meta name="baggage" content="secret']
    const reader = failingReader(chunks, failure, { stripMetaNames: ['baggage'] })
    expect(await readUntilError(reader)).toEqual({ text: '<title>t</title>', error: failure })
  })
})

it('cancels the source when the reader cancels', async () => {
  const cancel = vi.fn<(reason: unknown) => void>()
  const page = new Response(new ReadableStream({ cancel }))
  await rewritePlaceholderNonce(page, PLACEHOLDER, REAL).body!.cancel('client left')
  expect(cancel).toHaveBeenCalledExactlyOnceWith('client left')
})

it('rewrites through createNonceRewriteStream', async () => {
  const page = new Response(`<script nonce="${PLACEHOLDER}">`)
  const body = page.body!.pipeThrough(createNonceRewriteStream(PLACEHOLDER, REAL))
  expect(await new Response(body).text()).toBe(`<script nonce="${REAL}">`)
})
