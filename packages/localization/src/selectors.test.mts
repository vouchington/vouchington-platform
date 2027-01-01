import { describe, expect, it } from 'vitest'
import { CHROME_SELECTOR_ID, isMessageId, routeSelectorId } from './selectors.mts'

describe('stable route selector ids', () => {
  it('identifies each route by its pattern alone', () => {
    expect(routeSelectorId('/one')).toBe(routeSelectorId('/one'))
    expect(routeSelectorId('/one')).not.toBe(routeSelectorId('/two'))
    expect(routeSelectorId('/one')).toMatch(/^web\.route\.[a-f0-9]{16}$/)
    expect(isMessageId(CHROME_SELECTOR_ID)).toBe(true)
    expect(() => routeSelectorId('')).toThrow(/non-empty/)
    expect(() => routeSelectorId(1 as unknown as string)).toThrow(/non-empty/)
  })
})
