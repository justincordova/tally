import { cn } from '@/lib/cn'
import { formatMoney, isNegative, isZero } from '@/lib/money'

interface AmountProps {
  value: string
  currency?: string
  className?: string
}

/** One transaction's amount. Spending is plain ink; money in is green with a plus sign. */
export function Amount({ value, currency = 'USD', className }: AmountProps) {
  const moneyIn = !isNegative(value) && !isZero(value)
  return (
    <span className={cn('figures whitespace-nowrap', moneyIn && 'text-positive', className)}>
      {moneyIn
        ? formatMoney(value, { signed: true }, currency)
        : formatMoney(value, { absolute: true }, currency)}
    </span>
  )
}
