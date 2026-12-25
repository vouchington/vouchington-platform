import type { ResponseStreamEvent } from 'openai/resources/responses/responses'
import { isExplicitClientCancelError } from './classify.mts'
import {
  OpenAIResponseStreamIterationError,
  validateCompletedResponse,
  type CompletedOpenAIResponse,
} from './response.mts'

export interface StreamOpenAIResponseOptions {
  /** Awaited once, as soon as the response has an ID, so that it can be recorded or cancelled. */
  onResponseId?: ((responseId: string) => void | Promise<void>) | undefined
  /**
   * The signal the request was made with. The SDK ends an aborted stream without an error, so only
   * the signal can tell that apart from a stream that the provider cut short.
   */
  signal?: AbortSignal | null | undefined
}

/**
 * Yields the text of a Responses stream, and returns the completed response. When no text was
 * streamed, the text of the completed response is yielded once.
 *
 * A failed or incomplete response throws `OpenAIResponseNotCompletedError` with its usage. A stream
 * that breaks or stops early throws `OpenAIResponseStreamIterationError`, which says whether text had
 * already reached the caller. A cancellation or timeout is thrown unchanged.
 */
export async function* streamOpenAIResponseEvents(
  stream: AsyncIterable<ResponseStreamEvent>,
  { onResponseId, signal }: StreamOpenAIResponseOptions = {},
): AsyncGenerator<{ delta: string }, CompletedOpenAIResponse> {
  let emittedTextDelta = false
  let reportedResponseId = false
  for await (const event of wrapStreamErrors(stream, () => emittedTextDelta)) {
    if (event.type === 'response.created' && !reportedResponseId) {
      reportedResponseId = true
      await onResponseId?.(event.response.id)
    } else if (event.type === 'response.output_text.delta') {
      emittedTextDelta = true
      yield { delta: event.delta }
    } else if (
      event.type === 'response.completed' ||
      event.type === 'response.failed' ||
      event.type === 'response.incomplete'
    ) {
      const response = validateCompletedResponse(event.response)
      if (!emittedTextDelta && response.output_text) yield { delta: response.output_text }
      return response
    }
  }
  signal?.throwIfAborted()
  const cause = new Error('The stream ended without a terminal response')
  throw new OpenAIResponseStreamIterationError(emittedTextDelta, { cause })
}

/** Wraps only what the stream throws, never an error of the code that consumes it. */
async function* wrapStreamErrors(
  stream: AsyncIterable<ResponseStreamEvent>,
  hasEmittedTextDelta: () => boolean,
): AsyncGenerator<ResponseStreamEvent> {
  try {
    yield* stream
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === 'TimeoutError'
    if (isTimeout || isExplicitClientCancelError(error)) throw error
    throw new OpenAIResponseStreamIterationError(hasEmittedTextDelta(), { cause: error })
  }
}
