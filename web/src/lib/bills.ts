import type { Cadence } from '@/lib/cadence'
import { isDay } from '@/lib/dates'
import { isNegative, isZero, parseAmount } from '@/lib/money'

export interface BillDraft {
  cadence: Cadence
  /** What was typed, without the minus sign. */
  amount: string
  next: string
}

/** What to save, or null while something is missing. */
export function readBill({ cadence, amount, next }: BillDraft) {
  const parsed = parseAmount(amount)
  if (!parsed || isZero(parsed) || isNegative(parsed) || !isDay(next)) return null
  return { cadence, amount: `-${parsed}`, next_date: next }
}
