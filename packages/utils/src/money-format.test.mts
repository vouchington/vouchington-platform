import { describe, expect, it } from 'vitest'

import { createMoneyFormat, normalizeLocalizedMajorUnitDraft } from './money-format.mts'
import { createMoneyCatalog, MAX_MONEY_AMOUNT } from './money.mts'

const { formatMoney, majorUnitsInputValue, parseMajorUnitMoneyDraft } = createMoneyFormat(
  createMoneyCatalog(
    [
      { code: 'usd', minorUnitExponent: 2 },
      { code: 'jpy', minorUnitExponent: 0 },
      { code: 'bhd', minorUnitExponent: 3 },
    ] as const,
    6,
  ),
)

describe('formatMoney', () => {
  it('formats minor units, in currencies with and without a fraction', () => {
    expect(formatMoney({ amount: 12_345, currency: 'usd' }, 'en-US')).toBe('$123.45')
    expect(formatMoney({ amount: 5, currency: 'usd' }, 'en-US')).toBe('$0.05')
    expect(formatMoney({ amount: 0, currency: 'usd' }, 'en-US')).toBe('$0.00')
    expect(formatMoney({ amount: 12_345, currency: 'jpy' }, 'en-US')).toBe('¥12,345')
  })

  it('formats scaled money at its own scale', () => {
    const literalScale: { amount: number; currency: 'usd'; scale: 6 } = {
      amount: 35_000,
      currency: 'usd',
      scale: 6,
    }
    expect(formatMoney(literalScale, 'en-US')).toBe('$0.035')
    expect(
      formatMoney({ amount: Number.MAX_SAFE_INTEGER, currency: 'usd', scale: 6 }, 'en-US'),
    ).toBe('$9,007,199,254.740991')
  })

  it('formats aggregates beyond the safe integer range exactly', () => {
    expect(
      formatMoney({ amount: '180143985094819820001', currency: 'usd', scale: 6 }, 'en-US'),
    ).toBe('$180,143,985,094,819.820001')
  })

  it('formats for each locale, given as a string or a list', () => {
    const money = { amount: 123_456, currency: 'usd' } as const
    expect(formatMoney(money, 'en-US')).toBe('$1,234.56')
    expect(formatMoney(money, ['de-DE', 'en-US'])).toBe('1.234,56\u00A0$')
  })

  it.each([-1, 1.5, Number.NaN, 1e21])('rejects the amount %s', (amount) => {
    expect(() => formatMoney({ amount, currency: 'usd' }, 'en-US')).toThrow(TypeError)
  })
})

describe('majorUnitsInputValue', () => {
  it('returns a plain decimal string without trailing zeros', () => {
    expect(majorUnitsInputValue({ amount: 35_000, currency: 'usd', scale: 6 })).toBe('0.035')
    expect(majorUnitsInputValue({ amount: 12_300, currency: 'usd' })).toBe('123')
    expect(majorUnitsInputValue({ amount: 12_345, currency: 'usd' })).toBe('123.45')
    expect(majorUnitsInputValue({ amount: 12_300, currency: 'jpy' })).toBe('12300')
  })

  it.each([
    ['en', '1.234'],
    ['es', '1,234'],
    ['pt', '1,234'],
  ])('returns a value that parses back to the same amount in %s', (locale, expected) => {
    const money = { amount: 1234, currency: 'bhd' } as const
    const value = majorUnitsInputValue(money, locale)
    expect(value).toBe(expected)
    expect(parseMajorUnitMoneyDraft(value, 'bhd', locale)).toEqual({ accepted: true, money })
  })
})

describe('parseMajorUnitMoneyDraft', () => {
  it.each([
    ['', 'usd', null],
    ['0', 'usd', 0],
    ['12', 'usd', 1200],
    ['12.', 'usd', 1200],
    ['12.3', 'usd', 1230],
    ['12.34', 'usd', 1234],
    ['90071992547409.91', 'usd', MAX_MONEY_AMOUNT],
    ['', 'jpy', null],
    ['12', 'jpy', 12],
    ['9007199254740991', 'jpy', MAX_MONEY_AMOUNT],
  ] as const)('accepts %j in %s', (draft, currency, amount) => {
    expect(parseMajorUnitMoneyDraft(draft, currency, 'en')).toEqual({
      accepted: true,
      money: amount === null ? null : { amount, currency },
    })
  })

  it.each([
    ...['.5', '00', '01', '12.345', '12.3a', '12a', '-1', '1e2', '1,000', '90071992547409.92'].map(
      (draft) => [draft, 'usd'] as const,
    ),
    ...['.5', '00', '12.', '12.0', '9007199254740992'].map((draft) => [draft, 'jpy'] as const),
  ])('rejects %j in %s', (draft, currency) => {
    expect(parseMajorUnitMoneyDraft(draft, currency, 'en')).toEqual({ accepted: false })
  })

  it.each(['es', 'fr', 'pt'])('accepts a decimal comma or dot in %s', (locale) => {
    for (const [draft, amount] of [
      ['12,34', 1234],
      ['12,', 1200],
      ['12.34', 1234],
    ] as const) {
      expect(parseMajorUnitMoneyDraft(draft, 'usd', locale)).toEqual({
        accepted: true,
        money: { amount, currency: 'usd' },
      })
    }
    expect(parseMajorUnitMoneyDraft('12.3,4', 'usd', locale)).toEqual({ accepted: false })
  })

  it.each([
    ['en', '12,345.67'],
    ['es', '12.345,67'],
    ['pt', '12.345,67'],
    ['fr', '12\u202F345,67'],
    ['fr', '12\u00A0345,67'],
    ['fr', '12 345,67'],
  ])('accepts grouping before a decimal separator in %s draft %j', (locale, draft) => {
    expect(parseMajorUnitMoneyDraft(draft, 'usd', locale)).toEqual({
      accepted: true,
      money: { amount: 1_234_567, currency: 'usd' },
    })
  })

  it('accepts several groups and a trailing decimal separator', () => {
    expect(parseMajorUnitMoneyDraft('1.234.567,', 'usd', 'es')).toEqual({
      accepted: true,
      money: { amount: 123_456_700, currency: 'usd' },
    })
  })

  it.each([
    ['en', '12,345'],
    ['es', '12.345'],
    ['fr', '12 345'],
    ['es', '1,234.56'],
    ['es', '1.23,45'],
    ['es', '1.2345,67'],
    ['es', '1234.567,89'],
    ['es', '0.123,45'],
    ['es', '.123,45'],
    ['es', '1.234,567'],
    ['es', '1.234,56,7'],
    ['en-US-u-va-posix', '1,234.56'],
  ])('rejects ambiguous or malformed grouping in %s draft %j', (locale, draft) => {
    expect(parseMajorUnitMoneyDraft(draft, 'usd', locale)).toEqual({ accepted: false })
  })

  it('throws for a currency outside the catalog', () => {
    expect(() => parseMajorUnitMoneyDraft('1', 'eur' as 'usd', 'en')).toThrow('Unknown currency')
  })
})

describe('normalizeLocalizedMajorUnitDraft', () => {
  it('replaces the decimal separator with a dot', () => {
    expect(normalizeLocalizedMajorUnitDraft('12,34', 'es')).toBe('12.34')
    expect(normalizeLocalizedMajorUnitDraft('12.34', 'en')).toBe('12.34')
  })

  it('refuses dot grouping only where the locale makes it ambiguous', () => {
    expect(() => normalizeLocalizedMajorUnitDraft('1.234', 'es')).toThrow('ambiguous grouping')
    expect(normalizeLocalizedMajorUnitDraft('1.234', 'en')).toBe('1.234')
    expect(normalizeLocalizedMajorUnitDraft('1.234', 'fr')).toBe('1.234')
  })
})
