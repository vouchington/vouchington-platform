import type { NumberFormatLocale } from './format.mts'
import type { Money, ScaledMoney, ScaledMoneyAggregate } from './money.mts'

/** The parts of a `createMoneyCatalog` result that formatting and draft parsing need. */
export type MoneyFormatCatalog<Code extends string> = {
  getCurrency: (code: Code) => { minorUnitExponent: number }
  parseMajorUnitsToMoney: (value: string, currency: Code) => Money<Code>
}
export type FormattableMoney<Code extends string = string> =
  | Money<Code>
  | ScaledMoney<Code>
  | ScaledMoneyAggregate<Code>
export type ParsedMajorUnitMoneyDraft<Code extends string = string> =
  | { accepted: false }
  | { accepted: true; money: Money<Code> | null }

const CANONICAL_WHOLE_UNITS = /^(?:0|[1-9][0-9]*)$/
const DECIMAL_DIGITS = /^[0-9]*$/
const DOT_GROUPED_NUMBER = /^[1-9][0-9]{0,2}(?:\.[0-9]{3})+$/
const LEADING_GROUP = /^[1-9][0-9]{0,2}$/
const FULL_GROUP = /^[0-9]{3}$/
const formatters = new Map<string, Intl.NumberFormat>()
const localeSeparators = new Map<string, { decimal: string; group: string | undefined }>()

/**
 * Formats and parses money for the currencies of `catalog`. Amounts stay decimal strings on the
 * way to `Intl.NumberFormat`, never floats, so aggregates beyond the safe integer range are exact.
 */
export function createMoneyFormat<Code extends string>(catalog: MoneyFormatCatalog<Code>) {
  const scaleOf = (money: FormattableMoney<Code>) =>
    'scale' in money ? money.scale : catalog.getCurrency(money.currency).minorUnitExponent
  return {
    /** Formats at the value's own `scale`, or at its currency's minor units when it has none. */
    formatMoney: (money: FormattableMoney<Code>, locale: NumberFormatLocale): string => {
      const scale = scaleOf(money)
      return currencyFormatter(money.currency, scale, locale).format(
        decimalString(money.amount, scale) as Intl.StringNumericLiteral,
      )
    },
    /**
     * The decimal string, without grouping, for an input's initial value. Pass the locale that will
     * parse the draft: with a decimal comma, it rejects a value such as `1.234` as ambiguous.
     * The parser also rejects more decimals than the currency's minor unit, as a scaled amount can
     * have, and an amount over the money limit.
     */
    majorUnitsInputValue: (money: FormattableMoney<Code>, locale?: string): string => {
      const value = decimalString(money.amount, scaleOf(money))
      return locale === undefined ? value : value.replace('.', separatorsOf(locale).decimal)
    },
    /**
     * Parses what a user has typed so far. An empty draft is accepted as `null`, and a trailing
     * decimal separator is accepted when the currency has minor units. Grouping is accepted only
     * together with a decimal separator, as in `1,234.56`.
     */
    parseMajorUnitMoneyDraft: (
      draft: string,
      currency: Code,
      locale: string,
    ): ParsedMajorUnitMoneyDraft<Code> => {
      const exponent = catalog.getCurrency(currency).minorUnitExponent
      try {
        const canonicalDraft = normalizeLocalizedMajorUnitDraft(draft, locale)
        if (canonicalDraft === '') return { accepted: true, money: null }
        const value = completeDraft(canonicalDraft, exponent)
        if (value === null) return { accepted: false }
        return { accepted: true, money: catalog.parseMajorUnitsToMoney(value, currency) }
      } catch {
        return { accepted: false }
      }
    },
  }
}

/**
 * Replaces the locale's decimal separator with a dot. Drops grouping from a draft that also has a
 * decimal separator, such as `1.234,56` in Spanish, as it has only one reading. Throws on a draft
 * such as `1.234` in a locale that groups with dots and has a decimal comma: it could mean 1234 or
 * 1.234.
 */
export function normalizeLocalizedMajorUnitDraft(draft: string, locale: string): string {
  const { decimal, group } = separatorsOf(locale)
  if (decimal === ',' && group === '.' && !draft.includes(',') && DOT_GROUPED_NUMBER.test(draft)) {
    throw new TypeError('Money must not contain an ambiguous grouping separator')
  }
  const [whole = '', fraction, extra] = draft.split(decimal)
  if (group !== undefined && fraction !== undefined && extra === undefined) {
    // A keyboard types a plain space where French groups with a narrow no-break one.
    const groups = whole.split(/^\s$/.test(group) ? /\s/ : group)
    if (groups.length > 1 && isGrouped(groups)) return `${groups.join('')}.${fraction}`
  }
  return draft.replaceAll(decimal, '.')
}

function isGrouped([first = '', ...rest]: string[]): boolean {
  return LEADING_GROUP.test(first) && rest.every((digits) => FULL_GROUP.test(digits))
}

function completeDraft(draft: string, exponent: number): string | null {
  const [whole = '', fraction, extra] = draft.split('.')
  if (extra !== undefined || !CANONICAL_WHOLE_UNITS.test(whole)) return null
  if (fraction === undefined) return whole
  if (exponent === 0 || fraction.length > exponent || !DECIMAL_DIGITS.test(fraction)) return null
  return fraction === '' ? whole : draft
}

function separatorsOf(locale: string) {
  let separators = localeSeparators.get(locale)
  if (!separators) {
    const formatter = new Intl.NumberFormat(locale)
    const separator = (value: number, type: 'decimal' | 'group') =>
      formatter.formatToParts(value).find((part) => part.type === type)?.value
    separators = { decimal: separator(1.1, 'decimal')!, group: separator(10_000, 'group') }
    localeSeparators.set(locale, separators)
  }
  return separators
}

function currencyFormatter(currency: string, scale: number, locale: NumberFormatLocale) {
  const key = JSON.stringify([locale, currency, scale])
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: scale,
    })
    formatters.set(key, formatter)
  }
  return formatter
}

function decimalString(amount: number | string, scale: number): string {
  if (!CANONICAL_WHOLE_UNITS.test(String(amount)))
    throw new TypeError('Money amount must be a non-negative integer')
  const digits = String(amount).padStart(scale + 1, '0')
  const split = digits.length - scale
  const whole = digits.slice(0, split)
  const fraction = digits.slice(split).replace(/(?<!0)0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole
}
