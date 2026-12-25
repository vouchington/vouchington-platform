// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  FACEBOOK_SIGN_IN_SCRIPT_SRC,
  useFacebookSignIn,
  type FacebookApi,
  type FacebookLoginResponse,
} from './facebook-sign-in.mts'
import { resetScriptLoaderForTests } from './testing.mts'

const OPTIONS = { appId: 'app', version: 'v25.0' }
const CONNECTED = { status: 'connected', authResponse: { accessToken: 'token' } }

const script = () => document.head.querySelector('script')
const finishLoad = () => act(() => void script()?.dispatchEvent(new Event('load')))

function installFacebook(response: FacebookLoginResponse = CONNECTED) {
  const api = {
    init: vi.fn<FacebookApi['init']>(),
    login: vi.fn<FacebookApi['login']>((callback) => callback(response)),
  }
  window.FB = api
  return api
}

describe('useFacebookSignIn', () => {
  beforeEach(() => {
    resetScriptLoaderForTests()
    script()?.remove()
    delete window.FB
  })

  it('loads nothing and refuses to log in without an app ID', async () => {
    const api = installFacebook()
    const { result } = renderHook(() => useFacebookSignIn({ ...OPTIONS, appId: '' }))
    expect(result.current).toMatchObject({ isAvailable: false, isLoaded: false })
    expect(script()).toBeNull()
    await expect(result.current.login()).rejects.toMatchObject({ code: 'not_loaded' })
    expect(api.init).not.toHaveBeenCalled()
  })

  it('initializes the SDK once for every component on the page', async () => {
    const api = installFacebook()
    const { result } = renderHook(() => useFacebookSignIn(OPTIONS))
    renderHook(() => useFacebookSignIn(OPTIONS))
    expect(script()?.src).toBe(FACEBOOK_SIGN_IN_SCRIPT_SRC)
    expect(result.current.isLoaded).toBe(false)
    expect(api.init).not.toHaveBeenCalled()

    finishLoad()
    expect(result.current).toMatchObject({ isAvailable: true, isLoaded: true })
    await expect(result.current.login()).resolves.toBe('token')
    expect(api.init).toHaveBeenCalledExactlyOnceWith({
      appId: 'app',
      version: 'v25.0',
      cookie: false,
      xfbml: false,
    })
  })

  it('initializes again when the app ID or version changes', () => {
    const api = installFacebook()
    const { rerender } = renderHook((options) => useFacebookSignIn(options), {
      initialProps: OPTIONS,
    })
    finishLoad()
    rerender({ ...OPTIONS, appId: 'other' })
    rerender({ appId: 'other', version: 'v26.0' })
    expect(api.init.mock.calls.map(([{ appId, version }]) => [appId, version])).toEqual([
      ['app', 'v25.0'],
      ['other', 'v25.0'],
      ['other', 'v26.0'],
    ])
  })

  it.each([
    [undefined, 'email'],
    ['email,public_profile', 'email,public_profile'],
  ])('with scope %s, asks for %s', async (scope, expected) => {
    const api = installFacebook()
    const { result } = renderHook(() => useFacebookSignIn({ ...OPTIONS, ...(scope && { scope }) }))
    await result.current.login()
    expect(api.login).toHaveBeenCalledWith(expect.any(Function), { scope: expected })
  })

  it.each([
    [{ status: 'not_authorized' }, 'permission_denied', 'permissions not granted'],
    [{ status: 'unknown', authResponse: null }, 'not_completed', '(status: unknown)'],
    [{ status: 'connected' }, 'not_completed', '(status: connected)'],
    [{}, 'not_completed', '(status: none)'],
  ])('rejects %j with %s', async (response, code, message) => {
    installFacebook(response)
    const { result } = renderHook(() => useFacebookSignIn(OPTIONS))
    await expect(result.current.login()).rejects.toMatchObject({
      name: 'SignInError',
      code,
      message: expect.stringContaining(message),
    })
  })

  it('is not loaded when the script leaves no SDK behind', async () => {
    const { result } = renderHook(() => useFacebookSignIn(OPTIONS))
    finishLoad()
    expect(result.current.isLoaded).toBe(false)
    await expect(result.current.login()).rejects.toMatchObject({ code: 'not_loaded' })
  })

  it('reports a failed initialization at login, and recovers from it', async () => {
    const api = installFacebook()
    const cause = new Error('init failed')
    api.init.mockImplementationOnce(() => {
      throw cause
    })
    api.init.mockImplementationOnce(() => {
      throw cause
    })
    const { result } = renderHook(() => useFacebookSignIn(OPTIONS))
    finishLoad()
    await expect(result.current.login()).rejects.toMatchObject({ code: 'provider_error', cause })
    expect(api.login).not.toHaveBeenCalled()
    await expect(result.current.login()).resolves.toBe('token')
  })
})
