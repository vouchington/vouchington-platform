/**
 * Adds the `notice` listener methods that owned transactions attach around `BEGIN`
 * to a mock pool client, mutating it so every reference sees them.
 */
export function withNoticeEvents<Client extends object>(
  client: Client,
): Client & { on: () => void; off: () => void } {
  return Object.assign(client, { on() {}, off() {} })
}

/**
 * Makes a mock pool client answer the transaction probe, which sends an empty query and then
 * reads the status. The first status given to a client wins, so a test can set one before a
 * runtime helper applies the idle default.
 */
export function withTransactionStatus<Client extends object>(
  client: Client & { getTransactionStatus?: () => 'I' | 'T' },
  status: 'I' | 'T' = 'I',
): Client & { getTransactionStatus: () => 'I' | 'T' } {
  client.getTransactionStatus ??= () => status
  return client as Client & { getTransactionStatus: () => 'I' | 'T' }
}
