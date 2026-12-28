import type { Series } from '@/api/types'
import { addDays, addMonths, monthOf, monthRange } from '@/lib/dates'

export type Cadence = Series['cadence']

export const CADENCE: Record<Cadence, string> = {
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  half_yearly: 'Every 6 months',
  yearly: 'Every year',
}

export const CADENCES = Object.keys(CADENCE) as Cadence[]

const DAYS: Partial<Record<Cadence, number>> = { weekly: 7, biweekly: 14 }
const MONTHS: Partial<Record<Cadence, number>> = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  yearly: 12,
}

/** The first time a charge comes again after both its own day and today. */
export function nextDate(day: string, cadence: Cadence, today: string): string {
  let next = day
  for (let count = 1; next <= day || next <= today; count++) {
    const days = DAYS[cadence]
    if (days) {
      next = addDays(day, days * count)
      continue
    }
    const { from, to } = monthRange(addMonths(monthOf(day), (MONTHS[cadence] ?? 1) * count))
    // The 31st falls on the last day of a shorter month.
    const same = `${from.slice(0, 8)}${day.slice(8)}`
    next = same < to ? same : to
  }
  return next
}
