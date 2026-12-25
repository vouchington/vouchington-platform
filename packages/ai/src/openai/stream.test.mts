import { APIConnectionError, APIUserAbortError } from 'openai'
import type { ResponseStreamEvent } from 'openai/resources/responses/responses'
import { describe, expect, it, vi } from 'vitest'

import { streamOpenAIResponseEvents, type StreamOpenAIResponseOptions } from './index.mts'

const event = (value: object) => value as ResponseStreamEvent
const created = event({ type: 'response.created', response: { id: 'resp_1' } })
const inProgress = event({ type: 'response.in_progress' })
const delta = (text: string) => event({ type: 'response.output_text.delta', delta: text })
const ended = (status: string, text = '') => {
  const output = [{ type: 'message', content: [{ type: 'output_text', text }] }]
  return event({ type: `response.${status}`, response: { id: 'resp_1', status, output } })
}

async function* streamOf(events: ResponseStreamEvent[], error?: unknown) {
  yield* events
  if (error) throw error
}

async function read(
  stream: AsyncIterable<ResponseStreamEvent>,
  options?: StreamOpenAIResponseOptions,
) {
  const deltas: string[] = []
  const events = streamOpenAIResponseEvents(stream, options)
  let next = await events.next()
  while (!next.done) {
    deltas.push(next.value.delta)
    // oxlint-disable-next-line no-await-in-loop -- a generator is read in order
    next = await events.next()
  }
  return { deltas, response: next.value }
}

describe('streamOpenAIResponseEvents', () => {
  it('yields each delta, and returns the completed response', async () => {
    const events = [created, inProgress, delta('he'), delta('llo'), ended('completed', 'hello')]
    await expect(read(streamOf(events))).resolves.toMatchObject({
      deltas: ['he', 'llo'],
      response: { id: 'resp_1', status: 'completed', output_text: 'hello' },
    })
  })

  it.each([
    ['hello', ['hello']],
    ['', []],
  ])('without deltas, yields the final text %j as %j', async (text, deltas) => {
    await expect(read(streamOf([ended('completed', text)]))).resolves.toMatchObject({ deltas })
  })

  it('awaits the ID handler once, before any text', async () => {
    const order: string[] = []
    const onResponseId = vi.fn<(id: string) => Promise<void>>(async (id) => {
      await Promise.resolve()
      order.push(id)
    })
    const events = streamOpenAIResponseEvents(
      streamOf([created, created, delta('hi'), ended('completed', 'hi')]),
      { onResponseId },
    )
    for await (const { delta: text } of events) order.push(text)
    expect(order).toEqual(['resp_1', 'hi'])
  })

  it('does not blame the stream when the ID handler fails', async () => {
    const failure = new Error('could not record the ID')
    const onResponseId = () => Promise.reject(failure)
    await expect(read(streamOf([created]), { onResponseId })).rejects.toBe(failure)
  })

  it.each(['failed', 'incomplete'])('throws a %s response', async (status) => {
    await expect(read(streamOf([created, ended(status)]))).rejects.toMatchObject({
      name: 'OpenAIResponseNotCompletedError',
      status,
    })
  })

  it.each([
    [false, [created]],
    [true, [created, delta('he')]],
  ])('wraps a broken stream, with emittedTextDelta %s', async (emittedTextDelta, events) => {
    const cause = new APIConnectionError({ message: 'reset' })
    await expect(read(streamOf(events, cause))).rejects.toMatchObject({
      name: 'OpenAIResponseStreamIterationError',
      emittedTextDelta,
      cause,
    })
  })

  it.each([
    ['cancellation by the SDK', new APIUserAbortError()],
    ['cancellation by a signal', new DOMException('aborted', 'AbortError')],
    ['timeout', new DOMException('timed out', 'TimeoutError')],
  ])('throws a %s unchanged', async (_, error) => {
    await expect(read(streamOf([created], error))).rejects.toBe(error)
  })

  it('tells an aborted stream from one that the provider cut short', async () => {
    const reason = new Error('caller left')
    const name = 'OpenAIResponseStreamIterationError'
    const { signal } = new AbortController()
    await expect(read(streamOf([created]), { signal })).rejects.toMatchObject({
      name,
      emittedTextDelta: false,
    })
    await expect(read(streamOf([created, delta('he')]))).rejects.toMatchObject({
      name,
      emittedTextDelta: true,
    })
    await expect(read(streamOf([created]), { signal: AbortSignal.abort(reason) })).rejects.toBe(
      reason,
    )
  })
})
