// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  APPLE_SIGN_IN_SCRIPT_SRC,
  useAppleSignIn,
  type AppleSignInConfiguration,
  type AppleSignInResponse,
} from './apple-sign-in.mts'
import { resetScriptLoaderForTests } from './testing.mts'

const AUTHORIZATION = { id_token: 'id-token', code: 'code' }

function installApple(signIn: () => Promise<AppleSignInResponse>) {
  const init = vi.fn<(config: AppleSignInConfiguration) => void>()
  window.AppleID = { auth: { init, signIn } }
  return init
}

const script = () => document.head.querySelector('script')
const signIn = () =>
  renderHook(() => useAppleSignIn({ clientId: 'client', callbackPath: '/auth/apple' }))

describe('useAppleSignIn', () => {
  beforeEach(() => {
    resetScriptLoaderForTests()
    script()?.remove()
    delete window.AppleID
  })

  it('loads nothing without a client ID', () => {
    const { result } = renderHook(() => useAppleSignIn({ clientId: '', callbackPath: '/' }))
    expect(result.current).toMatchObject({ isAvailable: false, isLoaded: false })
    expect(script()).toBeNull()
  })

  it.each([
    ['load', true],
    ['error', false],
  ])('after the script %s event, isLoaded is %s', (event, isLoaded) => {
    const { result } = signIn()
    expect(script()?.src).toBe(APPLE_SIGN_IN_SCRIPT_SRC)
    act(() => {
      script()?.dispatchEvent(new Event(event))
    })
    expect(result.current).toMatchObject({ isAvailable: true, isLoaded })
  })

  it('fails when the library is missing', async () => {
    const { result } = signIn()
    await expect(result.current.login()).rejects.toThrow('Apple Sign In not loaded')
  })

  it('sends Apple the hashed nonce and returns the raw one', async () => {
    const init = installApple(async () => ({
      authorization: AUTHORIZATION,
      user: { name: { firstName: 'Ada', lastName: 'Lovelace' } },
    }))
    const { result } = signIn()
    await expect(result.current.login({ nonce: 'raw' })).resolves.toEqual({
      token: 'id-token',
      nonce: 'raw',
      userData: { name: 'Ada Lovelace' },
    })
    expect(init).toHaveBeenCalledExactlyOnceWith({
      clientId: 'client',
      scope: 'name email',
      redirectURI: `${window.location.origin}/auth/apple`,
      usePopup: true,
      nonce: createHash('sha256').update('raw').digest('hex'),
    })
  })

  it('generates a nonce and omits user data when Apple sends no name', async () => {
    installApple(async () => ({ authorization: AUTHORIZATION }))
    const { result } = signIn()
    const first = await result.current.login()
    const second = await result.current.login()
    expect(first).toEqual({ token: 'id-token', nonce: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(second.nonce).not.toBe(first.nonce)
  })

  it('refuses a second login while one is pending, then reports a cancellation', async () => {
    const popup = Promise.withResolvers<AppleSignInResponse>()
    const open = vi.fn<() => Promise<AppleSignInResponse>>(() => popup.promise)
    installApple(open)
    const { result } = signIn()
    const first = result.current.login()
    await expect(result.current.login()).rejects.toThrow('login already in progress')
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
    popup.reject(new Error('popup_closed_by_user'))
    await expect(first).rejects.toMatchObject({ name: 'OAuthCancelledError' })
  })
})
