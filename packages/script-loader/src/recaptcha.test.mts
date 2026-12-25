// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
