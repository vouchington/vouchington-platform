import type { BrowserContext, Frame, Page, Request } from '@playwright/test'
import type { BrowserIssue } from './browser-issue-records.mts'

function requestFrame(request: Request) {
  try {
    return request.frame()
  } catch {
    // Service workers and early navigation requests can lack a frame.
    return undefined
  }
}

// WebKit can report the old document's failures before the navigation request.
// Keep them reportable until that same frame commits a document navigation.
export class PrefetchCancellations {
  private readonly pending = new WeakMap<Frame, Set<BrowserIssue>>()
  private readonly navigating = new WeakMap<Frame, Set<BrowserIssue>>()

  private readonly issues: BrowserIssue[]
  constructor(issues: BrowserIssue[]) {
    this.issues = issues
  }

  track(
    context: BrowserContext,
    request: Request,
    issue: Extract<BrowserIssue, { type: 'requestfailed' }>,
  ) {
    const frame = requestFrame(request)
    if (!frame) return
    if (issue.resourceType === 'document') this.navigating.delete(frame)
    if (
      issue.failureText !== 'cancelled' ||
      issue.method !== 'GET' ||
      issue.resourceType !== 'fetch' ||
      context.browser()?.browserType().name() !== 'webkit'
    )
      return
    // Next uses 4 for a runtime navigation. RSC alone is also ordinary traffic.
    const marker = request.headers()['next-router-prefetch']
    if (marker !== '1' && marker !== '2') return
    const candidates = this.pending.get(frame) ?? new Set<BrowserIssue>()
    candidates.add(issue)
    this.pending.set(frame, candidates)
  }

  watch(page: Page) {
    const onRequest = (request: Request) => {
      const frame = requestFrame(request)
      if (!frame) return
      const candidates = this.pending.get(frame)
      this.pending.delete(frame)
      if (request.isNavigationRequest()) {
        if (candidates) this.navigating.set(frame, candidates)
        else if (!request.redirectedFrom()) this.navigating.delete(frame)
      }
    }
    const onNavigation = (frame: Frame) => {
      const candidates = this.navigating.get(frame)
      this.navigating.delete(frame)
      this.pending.delete(frame)
      if (candidates) {
        this.issues.splice(
          0,
          this.issues.length,
          ...this.issues.filter((issue) => !candidates.has(issue)),
        )
      }
    }
    page.on('request', onRequest)
    page.on('framenavigated', onNavigation)
    return () => {
      page.off('request', onRequest)
      page.off('framenavigated', onNavigation)
    }
  }
}
