// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { GOOGLE_SIGN_IN_SCRIPT_SRC, useGoogleSignIn } from './google-sign-in.mts'

// In its own file because the hook installs `onGoogleLibraryLoad` once per page.
it('is loaded once both the script and the library are ready', async () => {
  const existing = vi.fn<() => void>()
  window.onGoogleLibraryLoad = existing
  const { result } = renderHook(() => useGoogleSignIn({ clientId: 'client' }))
  const second = renderHook(() => useGoogleSignIn({ clientId: 'client' }))
  const script = document.head.querySelector('script')
  expect(script?.src).toBe(GOOGLE_SIGN_IN_SCRIPT_SRC)
  act(() => {
    script?.dispatchEvent(new Event('load'))
  })
  expect(result.current).toMatchObject({ isAvailable: true, isLoaded: false })
  await expect(result.current.login()).rejects.toMatchObject({
    name: 'SignInError',
    code: 'not_loaded',
  })

  window.google = { accounts: { id: { initialize: vi.fn(), prompt: vi.fn(), cancel: vi.fn() } } }
  act(() => window.onGoogleLibraryLoad?.())
  expect(existing).toHaveBeenCalledOnce()
  expect(result.current.isLoaded).toBe(true)
  expect(second.result.current.isLoaded).toBe(true)
})
