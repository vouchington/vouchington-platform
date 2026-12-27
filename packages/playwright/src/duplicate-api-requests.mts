export interface RecordedApiRequest {
  method: string
  url: string
}

/**
 * Requests a page may send more than once during one load, keyed by pathname (any query) or by an
 * exact path and query. Each value says why the repeat is intended.
 */
export type AllowedDuplicateApiRequests = Readonly<Record<string, string>>

export interface PageLoadApiRequestsOptions {
  /** The path prefix that marks an API request. Defaults to `/api/`. */
  pathPrefix?: string
  allowed?: AllowedDuplicateApiRequests
}

/** Records a same-origin request under `pathPrefix`; returns whether it was recorded. */
export function recordApiRequest(
  buffer: RecordedApiRequest[],
  pageOrigin: string,
  method: string,
  url: string,
  pathPrefix = '/api/',
): boolean {
  const parsed = new URL(url)
  if (parsed.origin !== pageOrigin || !parsed.pathname.startsWith(pathPrefix)) return false
  buffer.push({ method, url: `${parsed.pathname}${parsed.search}` })
  return true
}

/**
 * Returns `METHOD /path?query ×N` for each method and URL (query included) requested more than
 * once, skipping requests in the allow list.
 */
export function findDuplicateApiRequests(
  requests: readonly RecordedApiRequest[],
  allowed: AllowedDuplicateApiRequests = {},
): string[] {
  const counts = new Map<string, number>()
  for (const { method, url } of requests) {
    const { pathname } = new URL(url, 'http://duplicate-api-requests.invalid')
    if (Object.hasOwn(allowed, pathname) || Object.hasOwn(allowed, url)) continue
    const key = `${method} ${url}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([key, count]) => `${key} ×${count}`)
    .toSorted()
}

/**
 * Records one page load's API requests. `arm()` before navigating, call `record()` for every
 * request and `commit()` for every main-frame navigation. Recording starts when the
 * document the armed navigation requested commits: until then the previous document is still
 * alive, and what it sends is not counted. Each later navigation request (a redirect hop) pauses
 * recording until its own commit and starts the load over. `stop()` once the load is checked, so
 * later interactions are not counted either.
 */
export class PageLoadApiRequests {
  private readonly requests: RecordedApiRequest[] = []
  private armed = false
  /** The URL of the navigation request that has not committed yet. */
  private awaitedUrl: string | null = null
  private recording = false
  private readonly appOrigin: string
  private readonly options: PageLoadApiRequestsOptions

  constructor(appOrigin: string, options: PageLoadApiRequestsOptions = {}) {
    this.appOrigin = appOrigin
    this.options = options
  }

  arm(): void {
    this.requests.length = 0
    this.armed = true
    this.awaitedUrl = null
    this.recording = false
  }

  record(method: string, url: string, isMainFrameNavigation: boolean): void {
    if (isMainFrameNavigation) {
      if (!this.armed) return
      this.awaitedUrl = withoutHash(url)
      this.recording = false
      return
    }
    if (!this.recording) return
    recordApiRequest(this.requests, this.appOrigin, method, url, this.options.pathPrefix)
  }

  /**
   * Call with the main frame's URL each time it navigates. Playwright does not say whether that was a
   * new document, so only the URL of the pending navigation request counts as its commit. The old
   * document can call `history.pushState` in the meantime, which is ignored unless it sets that same
   * URL, as it can during a reload. Then the old document's later requests are counted too.
   */
  commit(url: string): void {
    if (this.awaitedUrl !== withoutHash(url)) return
    this.awaitedUrl = null
    this.requests.length = 0
    this.recording = true
  }

  /**
   * Stops recording and returns the duplicates, as `findDuplicateApiRequests` reports them. Throws
   * while the armed navigation, or a later navigation request, has not committed its document.
   */
  stop(): string[] {
    if (this.armed && !this.recording) {
      throw new Error('The armed navigation never committed a document, so no request was counted')
    }
    this.armed = false
    this.awaitedUrl = null
    this.recording = false
    return findDuplicateApiRequests(this.requests, this.options.allowed)
  }
}

function withoutHash(url: string): string {
  const parsed = new URL(url)
  parsed.hash = ''
  return parsed.href
}
