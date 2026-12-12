import { text } from 'node:stream/consumers'
import { describe, expect, it } from 'vitest'
import { createAwsReplayRequestHandler, replayAwsClient } from './aws-replay-request-handler.mts'
import { createProviderReplay } from './provider-replay.mts'
import { parseRecordedResponse } from './recorded-response.mts'

const wire = (raw: string) => parseRecordedResponse(Buffer.from(raw, 'utf8'))

describe('AWS replay edge cases', () => {
  it('returns an empty body stream for a bodiless response and rethrows request failures', async () => {
    const replay = createProviderReplay()
    replay.respondWith(wire('HTTP/1.1 204 No Content\n\n'))
    const handler = createAwsReplayRequestHandler(replay)
    const request = {
      method: 'GET',
      protocol: 'https:',
      hostname: 'a.example.com',
      path: '/',
      headers: {},
    }

    const { response } = await handler.handle(request)
    await expect(text(response.body)).resolves.toBe('')
    await expect(handler.handle(request)).rejects.toThrow(/no recorded response/)
  })

  it('forces every client instance through the replay handler', () => {
    class Client {
      config: { region: string; requestHandler?: unknown }
      constructor(config: { region: string; requestHandler?: unknown }) {
        this.config = config
      }
    }
    const replay = createProviderReplay()

    const client = new (replayAwsClient(Client, replay))({ region: 'r', requestHandler: 'prod' })

    expect(client.config.region).toBe('r')
    expect(client.config.requestHandler).toHaveProperty('handle')
  })
})

it('wraps active upload cancellation with the SDK abort name', async () => {
  const replay = createProviderReplay()
  replay.respondWith(wire('HTTP/1.1 200 OK\n\n'))
  const controller = new AbortController()
  const pending = createAwsReplayRequestHandler(replay).handle(
    {
      method: 'POST',
      protocol: 'https:',
      hostname: 'example.org',
      path: '/',
      headers: {},
      body: new ReadableStream<Uint8Array>(),
    },
    { abortSignal: controller.signal },
  )
  const reason = new Error('cancelled')
  controller.abort(reason)
  await expect(pending).rejects.toMatchObject({ name: 'AbortError', cause: reason })
})

it('consumes an empty GET once and omits a HEAD body', async () => {
  const replay = createProviderReplay()
  replay.respondWith(wire('HTTP/1.1 200 OK\n\n'), wire('HTTP/1.1 200 OK\n\ntext'))
  const response = await replay.fetch('https://example.org')
  expect(await response.text()).toBe('')
  await expect(response.text()).rejects.toThrow(TypeError)
  expect((await replay.fetch('https://example.org', { method: 'HEAD' })).body).toBeNull()
})
