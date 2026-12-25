// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resetScriptLoaderForTests } from './testing.mts'
import { useTurnstile, type TurnstileApi, type UseTurnstileOptions } from './turnstile.mts'

function renderWidget(options: Partial<UseTurnstileOptions> = {}, widgetId?: string) {
  const turnstile = {
    render: vi.fn<TurnstileApi['render']>(() => widgetId),
    reset: vi.fn<TurnstileApi['reset']>(),
    remove: vi.fn<TurnstileApi['remove']>(),
    getResponse: vi.fn<TurnstileApi['getResponse']>(),
  }
  window.turnstile = turnstile
  const base = { siteKey: 'site', onSuccess: vi.fn<(token: string) => void>() }
  const hook = renderHook(
    (props: Partial<UseTurnstileOptions>) => useTurnstile({ ...base, ...props }),
    { initialProps: options },
  )
  act(() => {
    document.head.querySelector('script')?.dispatchEvent(new Event('load'))
    hook.result.current.ref(document.createElement('div'))
  })
  return { ...hook, turnstile, widget: () => turnstile.render.mock.lastCall?.[1] }
}

describe('useTurnstile widget', () => {
  beforeEach(() => {
    resetScriptLoaderForTests()
    document.head.querySelector('script')?.remove()
  })

  it('passes the action and appearance, and renders again when the action changes', () => {
    const { rerender, turnstile, widget } = renderWidget(
      { action: 'posts-create', appearance: 'interaction-only' },
      'widget',
    )
    expect(widget()).toMatchObject({ action: 'posts-create', appearance: 'interaction-only' })

    rerender({ action: 'comments-create' })
    expect(turnstile.remove).toHaveBeenCalledWith('widget')
    expect(widget()).toMatchObject({ action: 'comments-create' })
    expect(widget()).not.toHaveProperty('appearance')
  })

  it.each(['reset', 'a token', 'a new widget'])('reports a widget error until %s', (recovery) => {
    const onError = vi.fn<() => void>()
    const { result, rerender, widget } = renderWidget({ onError }, 'widget')
    act(() => widget()?.['error-callback']?.())
    expect(result.current.isError).toBe(true)
    expect(onError).toHaveBeenCalledOnce()

    act(() => {
      if (recovery === 'reset') result.current.reset()
      else if (recovery === 'a token') widget()?.callback?.('token')
      else rerender({ onError, siteKey: 'other' })
    })
    expect(result.current.isError).toBe(false)
  })

  it('reports a widget that could not render until one does', () => {
    const { result, rerender, turnstile } = renderWidget()
    expect(result.current.isError).toBe(true)
    act(() => result.current.reset())
    expect(result.current.isError).toBe(true)
    expect(turnstile.render).toHaveBeenCalledOnce()

    turnstile.render.mockReturnValue('widget')
    rerender({ siteKey: 'other' })
    expect(result.current.isError).toBe(false)
  })
})
