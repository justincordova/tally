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
}

export function formatMoney(amount: string, options: MoneyOptions = {}, currency = 'USD'): string {
  const value = options.absolute ? amount.replace(/^-/, '') : amount
  // Banks also report currencies without an ISO code, such as USDT, which Intl rejects.
  const hasIsoCode = /^[A-Z]{3}$/i.test(currency)
  const text = new Intl.NumberFormat('en-US', {
    ...(hasIsoCode && { style: 'currency', currency }),
    signDisplay: options.signed ? 'exceptZero' : 'negative',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  })
    .format(value as Decimal)
    .replace('-', '\u2212')
  return hasIsoCode ? text : `${text} ${currency}`
}

export function isNegative(amount: string): boolean {
  return amount.startsWith('-') && /[1-9]/.test(amount)
}

export function isZero(amount: string): boolean {
  return !/[1-9]/.test(amount)
}

/** Whole cents are exact in JavaScript up to 90 trillion dollars, so split totals can use them. */
export function toCents(amount: string): number {
  const [whole = '0', fraction = ''] = amount.replace('-', '').split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return isNegative(amount) ? -cents : cents
}

export function fromCents(cents: number): string {
  const digits = String(Math.abs(cents)).padStart(3, '0')
  return `${cents < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`
}

/** Turns typed text such as "$1,200.5" into an API amount, or null if it isn't one. */
export function parseAmount(text: string): string | null {
  const typed = text.replace(/[$\s]/g, '').replace('\u2212', '-')
  // A comma only separates thousands, so "12,50" is a mistake and not 1,250.
  const plain = /^-?\d{1,3}(,\d{3})+(\.|$)/.test(typed) ? typed.replaceAll(',', '') : typed
  if (!/^-?(\d{1,12}(\.\d{0,2})?|\.\d{1,2})$/.test(plain)) return null
  return plain.replace(/^(-?)\./, '$10.').replace(/\.$/, '')
}

export const sumMoney = (amounts: string[]) =>
  fromCents(amounts.reduce((total, amount) => total + toCents(amount), 0))

/** An amount in whole dollars, for tables where cents only add noise. */
export const formatDollars = (amount: string) =>
  formatMoney(fromCents(Math.round(toCents(amount) / 100) * 100)).replace(/\.00$/, '')
