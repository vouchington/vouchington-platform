export type KeysetPagesOptions<Row> = {
  batchSize: number
  /** The most rows one run hands to `handler`. */
  maxRows: number
  /**
   * Read the next `limit` rows that sort after `after`, or the first rows when it is undefined.
   * A page shorter than `limit` ends the walk, so return fewer only when no more rows remain.
   */
  readPage: (after: Row | undefined, limit: number) => Promise<Row[]>
  handler: (rows: Row[]) => Promise<void>
}

export type KeysetPagesResult<Row> = { hasMore: boolean; lastRow?: Row }

/**
 * Walk a keyset in batches, finishing each page's query before its batch is yielded, so the
 * consumer holds no connection while it works. `readPage` must order by a unique key.
 */
export async function* readKeysetPages<Row>({
  batchSize,
  maxRows,
  readPage,
}: Omit<KeysetPagesOptions<Row>, 'handler'>): AsyncGenerator<Row[], KeysetPagesResult<Row>, void> {
  // A batch of no rows would never reach the end of the source.
  if (!(batchSize >= 1)) throw new RangeError('batchSize must be at least 1')
  if (!(maxRows >= 0)) throw new RangeError('maxRows must not be negative')
  let remaining = maxRows
  let lastRow: Row | undefined
  for (;;) {
    // Only the page that can reach maxRows reads one row more, to learn whether any remain.
    const limit = remaining <= batchSize ? remaining + 1 : batchSize
    // oxlint-disable-next-line no-await-in-loop -- each page starts after the previous page's last row
    const rows = await readPage(lastRow, limit)
    const batch = rows.slice(0, remaining)
    const exhausted = rows.length < limit
    if (batch.length > 0) {
      lastRow = batch.at(-1)
      remaining -= batch.length
      yield batch
    }
    if (exhausted || remaining === 0)
      return { hasMore: !exhausted, ...(lastRow !== undefined && { lastRow }) }
  }
}

/** `readKeysetPages` for a caller with one handler: each batch is handled before the next read. */
export async function executeHandlerWithKeysetPages<Row>({
  handler,
  ...pageOptions
}: KeysetPagesOptions<Row>): Promise<KeysetPagesResult<Row>> {
  const pages = readKeysetPages(pageOptions)
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- a batch is handled before the next one is read
    const page = await pages.next()
    if (page.done) return page.value
    // oxlint-disable-next-line no-await-in-loop -- a batch is handled before the next one is read
    await handler(page.value)
  }
}
