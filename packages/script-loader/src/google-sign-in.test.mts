// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  useGoogleSignIn,
  type GoogleIdConfiguration,
  type GooglePromptNotification,
} from './google-sign-in.mts'
import { resetScriptLoaderForTests } from './testing.mts'

function installGoogle() {
  const initialize = vi.fn<(config: GoogleIdConfiguration) => void>()
  const prompt = vi.fn<(callback: (notification: GooglePromptNotification) => void) => void>()
  const cancel = vi.fn<() => void>()
  window.google = { accounts: { id: { initialize, prompt, cancel } } }
  return {
    initialize,
    cancel,
    respond: (response: { credential?: string }) =>
      initialize.mock.lastCall?.[0].callback(response),
    notify: (state: { notDisplayed?: boolean; skipped?: boolean }) =>
      prompt.mock.lastCall?.[0]({
        isNotDisplayed: () => state.notDisplayed ?? false,
        isSkippedMoment: () => state.skipped ?? false,
      }),
  }
}

const idToken = (claims: { nonce?: string }) =>
  `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`
const script = () => document.head.querySelector('script')
const signIn = () => renderHook(() => useGoogleSignIn({ clientId: 'client' }))

describe('useGoogleSignIn', () => {
  beforeEach(() => {
    resetScriptLoaderForTests()
    script()?.remove()
    delete window.google
  })

  it('loads nothing without a client ID', () => {
    const existing = window.onGoogleLibraryLoad
    const { result, unmount } = renderHook(() => useGoogleSignIn({ clientId: '' }))
    expect(result.current).toMatchObject({ isAvailable: false, isLoaded: false })
    expect(script()).toBeNull()
    unmount()
    expect(window.onGoogleLibraryLoad).toBe(existing)
  })

  it('renders as not loaded on the server, even when the library is present', () => {
    installGoogle()
    const Status = () => String(useGoogleSignIn({ clientId: 'client' }).isLoaded)
    expect(renderToString(createElement(Status))).toBe('false')
  })

  it('resolves with the credential and passes the nonce', async () => {
    const google = installGoogle()
    const { result } = signIn()
    const login = result.current.login({ nonce: 'nonce' })
    google.notify({})
    google.respond({ credential: 'id-token' })
    await expect(login).resolves.toBe('id-token')
    expect(google.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ client_id: 'client', nonce: 'nonce', auto_select: false }),
    )
  })

  it.each([
    ['no credential', (google: ReturnType<typeof installGoogle>) => google.respond({})],
    [
      'a hidden prompt',
      (google: ReturnType<typeof installGoogle>) => google.notify({ notDisplayed: true }),
    ],
    [
      'a skipped prompt',
      (google: ReturnType<typeof installGoogle>) => google.notify({ skipped: true }),
    ],
  ])('treats %s as cancelled, then allows another login', async (_name, cancel) => {
    const google = installGoogle()
    const { result } = signIn()
    const login = result.current.login()
    cancel(google)
    await expect(login).rejects.toMatchObject({ name: 'OAuthCancelledError' })

    const retry = result.current.login()
    google.respond({ credential: 'second' })
    await expect(retry).resolves.toBe('second')
    expect(google.initialize.mock.lastCall?.[0]).not.toHaveProperty('nonce')
  })

  it('ignores a late response from an earlier login', async () => {
    const google = installGoogle()
    const { result } = signIn()
    const first = result.current.login()
    const firstCallback = google.initialize.mock.lastCall?.[0].callback
    google.notify({ skipped: true })
    await expect(first).rejects.toMatchObject({ name: 'OAuthCancelledError' })

    const second = result.current.login()
    firstCallback?.({ credential: 'stale' })
    google.respond({ credential: 'fresh' })
    await expect(second).resolves.toBe('fresh')
  })

  it('gives a code to an error thrown while the login starts, then allows another', async () => {
    const google = installGoogle()
    const cause = new Error('bad configuration')
    google.initialize.mockImplementationOnce(() => {
      throw cause
    })
    const { result } = signIn()
    await expect(result.current.login()).rejects.toMatchObject({ code: 'provider_error', cause })
    const retry = result.current.login()
    google.respond({ credential: 'id-token' })
    await expect(retry).resolves.toBe('id-token')
    expect(google.cancel).not.toHaveBeenCalled()
  })

  it('compares the nonce the login started with', async () => {
    const google = installGoogle()
    const { result } = signIn()
    const options = { nonce: 'first' }
    const login = result.current.login(options)
    options.nonce = 'second'
    const credential = idToken({ nonce: 'first' })
    google.respond({ credential })
    await expect(login).resolves.toBe(credential)
  })

  it("ignores an earlier login's token sent to the latest callback", async () => {
    const google = installGoogle()
    const { result } = signIn()
    const replaced = result.current.login({ nonce: 'first' })
    const login = result.current.login({ nonce: 'sécond' })
    await expect(replaced).rejects.toMatchObject({ name: 'OAuthCancelledError' })
    google.respond({ credential: idToken({ nonce: 'first' }) })
    google.respond({ credential: idToken({}) })
    const credential = idToken({ nonce: 'sécond' })
    google.respond({ credential })
    await expect(login).resolves.toBe(credential)
  })

  it('replaces a login that is still pending, from any component', async () => {
    const google = installGoogle()
    const { result } = signIn()
    const first = result.current.login()
    const second = result.current.login()
    await expect(first).rejects.toMatchObject({ name: 'OAuthCancelledError' })
    expect(google.cancel).toHaveBeenCalledOnce()

    const other = signIn()
    const third = other.result.current.login()
    await expect(second).rejects.toMatchObject({ name: 'OAuthCancelledError' })
    google.respond({ credential: 'id-token' })
    await expect(third).resolves.toBe('id-token')
  })

  it('cancels a pending login only when its own component unmounts', async () => {
    const google = installGoogle()
    const owner = signIn()
    const other = signIn()
    const login = owner.result.current.login()
    other.unmount()
    expect(google.cancel).not.toHaveBeenCalled()
    owner.unmount()
    expect(google.cancel).toHaveBeenCalledOnce()
    await expect(login).rejects.toMatchObject({ name: 'OAuthCancelledError' })
  })
})
