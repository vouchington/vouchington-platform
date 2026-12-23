// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  GOOGLE_SIGN_IN_SCRIPT_SRC,
  useGoogleSignIn,
  type GoogleIdConfiguration,
  type GooglePromptNotification,
} from './google-sign-in.mts'
import { resetScriptLoaderForTests } from './testing.mts'

function installGoogle() {
  const initialize = vi.fn<(config: GoogleIdConfiguration) => void>()
  const prompt = vi.fn<(callback: (notification: GooglePromptNotification) => void) => void>()
  window.google = { accounts: { id: { initialize, prompt } } }
  return {
    initialize,
    respond: (response: { credential?: string }) =>
      initialize.mock.lastCall?.[0].callback(response),
    notify: (state: { notDisplayed?: boolean; skipped?: boolean }) =>
      prompt.mock.lastCall?.[0]({
        isNotDisplayed: () => state.notDisplayed ?? false,
        isSkippedMoment: () => state.skipped ?? false,
      }),
  }
}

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

  it('is loaded once both the script and the library are ready', async () => {
    const existing = vi.fn<() => void>()
    window.onGoogleLibraryLoad ??= existing
    const { result, unmount } = signIn()
    const second = signIn()
    expect(script()?.src).toBe(GOOGLE_SIGN_IN_SCRIPT_SRC)
    act(() => {
      script()?.dispatchEvent(new Event('load'))
    })
    expect(result.current).toMatchObject({ isAvailable: true, isLoaded: false })
    await expect(result.current.login()).rejects.toThrow('Google Identity Services not loaded')

    installGoogle()
    act(() => window.onGoogleLibraryLoad?.())
    expect(existing).toHaveBeenCalledOnce()
    expect(result.current.isLoaded).toBe(true)
    expect(second.result.current.isLoaded).toBe(true)
    unmount()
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

  it('refuses a second login while one is pending', async () => {
    const google = installGoogle()
    const { result } = signIn()
    const first = result.current.login()
    await expect(result.current.login()).rejects.toThrow('login already in progress')
    google.respond({ credential: 'id-token' })
    await expect(first).resolves.toBe('id-token')
  })

  it('refuses a login while another component has one pending', async () => {
    const google = installGoogle()
    const first = signIn().result.current.login()
    const other = signIn()
    await expect(other.result.current.login()).rejects.toThrow('login already in progress')
    other.unmount()
    google.respond({ credential: 'id-token' })
    await expect(first).resolves.toBe('id-token')
  })

  it('cancels a pending login on unmount, then allows another', async () => {
    const google = installGoogle()
    const { result, unmount } = signIn()
    const login = result.current.login()
    unmount()
    await expect(login).rejects.toMatchObject({ name: 'OAuthCancelledError' })

    const next = signIn().result.current.login()
    google.respond({ credential: 'id-token' })
    await expect(next).resolves.toBe('id-token')
  })
})
