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
  private readonly navigating = new WeakMap<
    Frame,
    { request: Request; candidates: Set<BrowserIssue> }
  >()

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
        const previous = this.navigating.get(frame)
        if (candidates) this.navigating.set(frame, { request, candidates })
        else if (previous && request.redirectedFrom() === previous.request)
          previous.request = request
        else this.navigating.delete(frame)
      }
    }
    const onNavigation = (frame: Frame) => {
      this.pending.delete(frame)
      const navigation = this.navigating.get(frame)
      if (!navigation) return
      // A hash change or pushState can fire while the document is still pending.
      const response = navigation.request.existingResponse()
      if (!response) return
      this.navigating.delete(frame)
      if (
        response.status() === 204 ||
        response.status() === 205 ||
        /^attachment\b/i.test(response.headers()['content-disposition'] ?? '') ||
        response.url().split('#')[0] !== frame.url().split('#')[0]
      )
        return
      const { candidates } = navigation
      this.issues.splice(
        0,
        this.issues.length,
        ...this.issues.filter((issue) => !candidates.has(issue)),
      )
    }
    page.on('request', onRequest)
    page.on('framenavigated', onNavigation)
    return () => {
      page.off('request', onRequest)
      page.off('framenavigated', onNavigation)
    }
  }
}
