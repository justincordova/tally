import { addMonths } from '@/lib/dates'

export const SPENDING_RANGES = ['6-months', '12-months', 'this-year', 'last-year'] as const
export type SpendingRange = (typeof SPENDING_RANGES)[number]

export function readSpendingRange(search: Record<string, unknown>): { range?: SpendingRange } {
  const range = SPENDING_RANGES.find((option) => option === search.range)
  return range ? { range } : {}
}

/** The first and last month of a range, where `current` is the month it is now. */
export function monthsIn(range: SpendingRange, current: string): { from: string; to: string } {
  const year = Number(current.slice(0, 4))
  if (range === 'last-year') return { from: `${year - 1}-01`, to: `${year - 1}-12` }
  if (range === 'this-year') return { from: `${year}-01`, to: current }
  return { from: addMonths(current, range === '12-months' ? -11 : -5), to: current }
}
