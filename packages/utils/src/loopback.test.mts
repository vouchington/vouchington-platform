import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import {
  FetchSafePortExhaustedError,
  listenOnFetchSafeEphemeralPort,
  listenOnFetchSafeLoopback,
} from './fetch-ports.mts'

class Server extends EventEmitter {
  closed = 0
  constructor(private readonly addresses: (string | null | { port: number })[]) {
    super()
  }
  listen(_port: number, _host: string) {
    this.emit('listening')
  }
  address() {
    return this.addresses.shift() ?? null
  }
  close(done: (error?: Error) => void) {
    this.closed++
    done()
  }
}

it('serves an HTTP response from the selected origin', async () => {
  await using server = createServer((_request, response) => response.end('ready'))
  const initialListeners = server.listenerCount('listening')
  const origin = await listenOnFetchSafeLoopback(server)
  expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u)
  expect(server.listenerCount('error')).toBe(0)
  expect(server.listenerCount('listening')).toBe(initialListeners)
  expect(await (await fetch(origin)).text()).toBe('ready')
})

it('closes invalid, forbidden and reserved bindings before accepting a port', async () => {
  const server = new Server([
    null,
    'pipe',
    { port: 0 },
    { port: 22 },
    { port: 4000 },
    { port: 4999 },
    { port: 5000 },
  ])
  expect(
    await listenOnFetchSafeEphemeralPort(server, { reservedRanges: [{ first: 4000, last: 4999 }] }),
  ).toBe(5000)
  expect(server.closed).toBe(6)
})

it('closes the final rejected binding', async () => {
  const server = new Server([{ port: 22 }])
  const binding = listenOnFetchSafeEphemeralPort(server, { maxBindAttempts: 1 })
  await expect(binding).rejects.toBeInstanceOf(FetchSafePortExhaustedError)
  await expect(binding).rejects.toMatchObject({ maxBindAttempts: 1 })
  expect(server.closed).toBe(1)
})

it('rejects invalid retry budgets before binding', async () => {
  for (const maxBindAttempts of [0, Infinity]) {
    await expect(
      listenOnFetchSafeEphemeralPort(new Server([]), { maxBindAttempts }),
    ).rejects.toThrow(RangeError)
  }
})

it.each([
  [1.5, 2],
  [1, 2.5],
  [0, 1],
  [1, 65536],
  [100, 50],
])('rejects invalid range %i through %i', async (first, last) => {
  await expect(
    listenOnFetchSafeEphemeralPort(new Server([]), { reservedRanges: [{ first, last }] }),
  ).rejects.toThrow(RangeError)
})

it.each(['throw', 'emit'])('cleans up after a bind error via %s', async (mode) => {
  const server = new Server([])
  const error = new Error('bind failed')
  server.listen = () => {
    if (mode === 'throw') throw error
    server.emit('error', error)
  }
  await expect(listenOnFetchSafeEphemeralPort(server)).rejects.toBe(error)
  expect(server.listenerCount('error')).toBe(0)
  expect(server.listenerCount('listening')).toBe(0)
})

it('stops retrying when close fails', async () => {
  const server = new Server([])
  const error = new Error('close failed')
  server.close = (done) => done(error)
  await expect(listenOnFetchSafeEphemeralPort(server)).rejects.toBe(error)
})
