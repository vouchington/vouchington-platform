import { EventEmitter } from 'node:events'

import { describe, expect, it } from 'vitest'

import { openTransaction } from './transaction-begin.mts'

type BatchClient = Parameters<typeof openTransaction>[0]

function noticeClient(pipeline?: boolean) {
  const client = new EventEmitter() as EventEmitter & BatchClient & { pipeline?: boolean }
  if (pipeline !== undefined) client.pipeline = pipeline
  return client
}

describe('openTransaction', () => {
  it('pipelines the opening statements and restores the client', async () => {
    const client = noticeClient(false)
    const seen: Array<boolean | undefined> = []
    const control = async () => seen.push(client.pipeline)
    await openTransaction(client, [control, control], true)
    expect(seen).toEqual([true, true])
    expect(client.pipeline).toBe(false)
    expect(client.listenerCount('notice')).toBe(0)
  })

  it('rejects a nested BEGIN and ignores unrelated notices', async () => {
    const client = noticeClient()
    const notify = (code: string) => async () => client.emit('notice', { code })
    await expect(openTransaction(client, [notify('00000')], false)).resolves.toBeUndefined()
    await expect(openTransaction(client, [notify('25001')], false)).rejects.toThrow(
      'already has a transaction open',
    )
    expect(client.pipeline).toBeUndefined()
    expect(client.listenerCount('notice')).toBe(0)
  })

  it('rejects with the error of a failed opening statement', async () => {
    const client = noticeClient()
    const failure = new Error('begin failed')
    await expect(openTransaction(client, [() => Promise.reject(failure)], true)).rejects.toBe(
      failure,
    )
    expect(client.listenerCount('notice')).toBe(0)
  })
})
