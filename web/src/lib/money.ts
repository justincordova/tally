/**
 * Amounts arrive as decimal strings and are only ever displayed here, never added up.
 * Intl formats the string exactly, without a trip through floating point.
 */
type Decimal = Intl.StringNumericLiteral

interface MoneyOptions {
  /** Show a plus sign on money in. */
  signed?: boolean
  /** Drop the minus sign, for labels like "$18 over". */
  absolute?: boolean
  /** Leave out the cents. */
  whole?: boolean
}

export function formatMoney(amount: string, options: MoneyOptions = {}, currency = 'USD'): string {
  const value = options.absolute ? amount.replace(/^-/, '') : amount
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    signDisplay: options.signed ? 'exceptZero' : 'negative',
    maximumFractionDigits: options.whole ? 0 : 2,
    minimumFractionDigits: options.whole ? 0 : 2,
  })
    .format(value as Decimal)
    .replace('-', '\u2212')
}

export function isNegative(amount: string): boolean {
  return amount.startsWith('-') && /[1-9]/.test(amount)
}

export function isZero(amount: string): boolean {
  return !/[1-9]/.test(amount)
}
