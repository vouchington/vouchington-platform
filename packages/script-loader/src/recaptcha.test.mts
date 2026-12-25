// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useRecaptchaEnterprise, type RecaptchaEnterpriseApi } from './recaptcha.mts'
import { resetScriptLoaderForTests } from './testing.mts'

const script = () => document.head.querySelector('script')

function installRecaptcha(api: Partial<RecaptchaEnterpriseApi> = {}) {
  const enterprise = {
    ready: vi.fn<RecaptchaEnterpriseApi['ready']>((callback) => callback()),
    execute: vi.fn<RecaptchaEnterpriseApi['execute']>(async () => 'token'),
    ...api,
  }
  window.grecaptcha = { enterprise }
  return enterprise
}

describe('useRecaptchaEnterprise', () => {
  beforeEach(() => {
    resetScriptLoaderForTests()
    script()?.remove()
    delete window.grecaptcha
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads nothing and resolves null without a site key', async () => {
    const { execute } = installRecaptcha()
    const { result } = renderHook(() => useRecaptchaEnterprise({ siteKey: '' }))
    expect(script()).toBeNull()
    await expect(result.current.execute('create_post')).resolves.toBeNull()
    expect(execute).not.toHaveBeenCalled()
  })

  it('loads the script for the site key', () => {
    renderHook(() => useRecaptchaEnterprise({ siteKey: 'a&b' }))
    expect(script()?.src).toBe('https://www.google.com/recaptcha/enterprise.js?render=a%26b')
  })

  it('adds the site key to a script URL that already has a query', () => {
    const scriptSrc = 'https://www.recaptcha.net/recaptcha/enterprise.js?hl=fr'
    renderHook(() => useRecaptchaEnterprise({ siteKey: 'site', scriptSrc }))
    expect(script()?.src).toBe(`${scriptSrc}&render=site`)
  })

  it.each<[string, number | undefined, number, Partial<RecaptchaEnterpriseApi>]>([
    ['is never ready', undefined, 10_000, { ready: () => {} }],
    ['never answers', 500, 500, { execute: () => new Promise<string>(() => {}) }],
  ])('resolves null in time when the library %s', async (_, timeoutMs, expected, api) => {
    vi.useFakeTimers()
    installRecaptcha(api)
    const { result } = renderHook(() =>
      useRecaptchaEnterprise({ siteKey: 'site', ...(timeoutMs && { timeoutMs }) }),
    )
    const settled = vi.fn<(token: string | null) => void>()
    void result.current.execute('create_post').then(settled)
    await vi.advanceTimersByTimeAsync(expected - 1)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('leaves no timer behind after a token', async () => {
    vi.useFakeTimers()
    installRecaptcha()
    const { result } = renderHook(() => useRecaptchaEnterprise({ siteKey: 'site' }))
    await expect(result.current.execute('create_post')).resolves.toBe('token')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('asks for a token only once the library is ready', async () => {
    let markReady = () => {}
    const { execute } = installRecaptcha({
      ready: (callback) => {
        markReady = callback
      },
    })
    const { result } = renderHook(() => useRecaptchaEnterprise({ siteKey: 'site' }))
    const token = result.current.execute('create_post')
    await act(async () => {})
    expect(execute).not.toHaveBeenCalled()

    markReady()
    await expect(token).resolves.toBe('token')
    expect(execute).toHaveBeenCalledWith('site', { action: 'create_post' })
  })

  it('resolves null when the library is missing', async () => {
    const { result } = renderHook(() => useRecaptchaEnterprise({ siteKey: 'site' }))
    await expect(result.current.execute('create_post')).resolves.toBeNull()
    window.grecaptcha = {}
    await expect(result.current.execute('create_post')).resolves.toBeNull()
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('refused'))],
    [
      'throws',
      () => {
        throw new Error('invalid site key')
      },
    ],
  ])('resolves null when the library %s', async (_, execute) => {
    installRecaptcha({ execute })
    const { result } = renderHook(() => useRecaptchaEnterprise({ siteKey: 'site' }))
    await expect(result.current.execute('create_post')).resolves.toBeNull()
  })
})
