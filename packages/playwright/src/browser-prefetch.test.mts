import type { BrowserContext } from '@playwright/test'
import { expect, it } from 'vitest'
import { BrowserIssueMonitor } from './browser-errors.mts'
import {
  MockBrowserContext,
  createRequest,
  createTestInfo,
} from './browser-issue-monitor-test-helpers.mts'

function documentResponse(status = 200, disposition?: string, url = 'https://example.org/') {
  return {
    status: () => status,
    headers: () => ({ 'content-disposition': disposition }),
    url: () => url,
  }
}

function setup(browser = 'webkit') {
  const context = Object.assign(new MockBrowserContext(), {
    browser: () => ({ browserType: () => ({ name: () => browser }) }),
  })
  const monitor = new BrowserIssueMonitor(createTestInfo().testInfo)
  monitor.monitorContext(context as unknown as BrowserContext)
  const page = Object.assign(new MockBrowserContext(), { mainFrame: () => frame })
  context.emit('page', page as never)
  const frame = { url: () => 'https://example.org/' }
  function fail(marker = '1', overrides = {}) {
    context.emit('requestfailed', {
      ...createRequest({ failureText: 'cancelled', resourceType: 'fetch', ...overrides }),
      frame: () => frame,
      headers: () => ({ rsc: '1', 'next-router-prefetch': marker }),
    } as never)
  }
  function navigate(target = frame, response = documentResponse()) {
    const request = {
      frame: () => target,
      existingResponse: () => response,
      redirectedFrom: () => null,
      isNavigationRequest: () => true,
    }
    page.emit('request', request as never)
    page.emit('framenavigated', target as never)
    page.emit('requestfinished', request as never)
  }
  return { fail, navigate, monitor, page, frame }
}

it('ignores WebKit prefetch cancellations immediately preceding a same-frame reload', async () => {
  const { fail, navigate, monitor } = setup()
  fail()
  fail('2')
  navigate()
  await expect(monitor.assertNoIssues()).resolves.toBeUndefined()
})

it.each([
  ['unmarked RSC', '', {}],
  ['runtime navigation', '4', {}],
  ['mutation', '1', { method: 'POST' }],
  ['script', '1', { resourceType: 'script' }],
  ['network failure', '1', { failureText: 'connection cancelled' }],
] as const)('reports a failed %s across navigation', async (_, marker, overrides) => {
  const { fail, navigate, monitor } = setup()
  fail(marker, overrides)
  navigate()
  await expect(monitor.assertNoIssues()).rejects.toThrow(/requestfailed/)
})

it('keeps cancellations in a frame that stayed put', async () => {
  const { fail, navigate, monitor } = setup()
  fail()
  navigate({ url: () => 'https://example.org/' })
  await expect(monitor.assertNoIssues()).rejects.toThrow(/requestfailed/)
})

it('keeps an earlier cancellation when the frame continues fetching', async () => {
  const { fail, navigate, monitor, page, frame } = setup()
  fail()
  page.emit('request', { frame: () => frame, isNavigationRequest: () => false } as never)
  navigate()
  await expect(monitor.assertNoIssues()).rejects.toThrow(/requestfailed/)
})

it('keeps cancellations outside WebKit', async () => {
  const { fail, navigate, monitor } = setup('chromium')
  fail()
  navigate()
  await expect(monitor.assertNoIssues()).rejects.toThrow(/requestfailed/)
})

it('handles requests without frames and preserves candidates across redirects', async () => {
  const { fail, monitor, page, frame } = setup()
  page.emit('request', createRequest({ frameThrows: true }) as never)
  fail()
  const navigation = { frame: () => frame, isNavigationRequest: () => true }
  page.emit('request', navigation as never)
  const redirected = {
    ...navigation,
    redirectedFrom: () => navigation,
    existingResponse: () => documentResponse(),
  }
  page.emit('request', redirected as never)
  page.emit('framenavigated', frame as never)
  page.emit('load')
  page.emit('requestfinished', redirected as never)
  page.emit('load')
  await expect(monitor.assertNoIssues()).resolves.toBeUndefined()
})

it('keeps the failure if a document request aborts before a hash change', async () => {
  const { fail, monitor, page, frame } = setup()
  fail()
  page.emit('request', { frame: () => frame, isNavigationRequest: () => true } as never)
  fail('', { resourceType: 'document', failureText: 'net::ERR_ABORTED' })
  page.emit('framenavigated', frame as never)
  await expect(monitor.assertNoIssues()).rejects.toThrow(/Failure: cancelled/)
})

it('keeps a cancelled prefetch when a hash change precedes document failure', async () => {
  const { fail, monitor, page, frame } = setup()
  fail()
  page.emit('request', {
    frame: () => frame,
    isNavigationRequest: () => true,
    existingResponse: () => null,
  } as never)
  page.emit('framenavigated', frame as never)
  fail('', { resourceType: 'document', failureText: 'net::ERR_ABORTED' })
  await expect(monitor.assertNoIssues()).rejects.toThrow(/Failure: cancelled/)
})

it.each([
  ['no content', documentResponse(204)],
  ['reset content', documentResponse(205)],
  ['download', documentResponse(200, 'Attachment; filename=file.txt')],
  ['different URL', documentResponse(200, undefined, 'https://example.org/other')],
] as const)('keeps the cancellation for a same-document event with %s', async (_, response) => {
  const { fail, navigate, monitor, frame } = setup()
  fail()
  navigate(frame, response)
  await expect(monitor.assertNoIssues()).rejects.toThrow(/Failure: cancelled/)
})

it('keeps a cancellation if the old document pushes history after reload headers and the body fails', async () => {
  const { fail, monitor, page, frame } = setup()
  fail()
  page.emit('request', {
    frame: () => frame,
    isNavigationRequest: () => true,
    existingResponse: () => documentResponse(),
  } as never)
  page.emit('framenavigated', frame as never)
  fail('', { resourceType: 'document', failureText: 'The network connection was lost.' })
  await expect(monitor.assertNoIssues()).rejects.toThrow(/Failure: cancelled/)
})

it('does not clear candidates when a superseded request finishes', async () => {
  const { fail, page, frame, monitor } = setup()
  fail()
  const request = {
    frame: () => frame,
    isNavigationRequest: () => true,
    existingResponse: () => documentResponse(),
    redirectedFrom: () => null,
  }
  page.emit('request', request as never)
  page.emit('framenavigated', frame as never)
  page.emit('request', { ...request } as never)
  page.emit('requestfinished', request as never)
  await expect(monitor.assertNoIssues()).rejects.toThrow(/Failure: cancelled/)
})
