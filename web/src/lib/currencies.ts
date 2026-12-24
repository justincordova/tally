const COMMON = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'JPY', 'CHF', 'MXN', 'BRL', 'INR', 'CNY']

const names = new Intl.DisplayNames('en-US', { type: 'currency' })

/** The common currencies, plus the one an account already has. */
export function currencyOptions(current = 'USD') {
  const codes = COMMON.includes(current) ? COMMON : [...COMMON, current]
  return codes.map((value) => {
    const name = names.of(value) ?? value
    return { value, label: name === value ? value : `${value}, ${name}` }
  })
}
