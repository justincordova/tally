import { expect, it } from 'vitest'
import { nextDate, type Cadence } from '@/lib/cadence'

it.each<[Cadence, string, string]>([
  ['weekly', '2026-12-10', '2026-12-24'],
  ['biweekly', '2026-12-10', '2026-12-24'],
  ['monthly', '2026-12-23', '2027-01-23'],
  ['monthly', '2026-11-30', '2026-12-30'],
  ['monthly', '2027-01-31', '2027-02-28'],
  ['quarterly', '2026-01-15', '2027-01-15'],
  ['half_yearly', '2026-08-31', '2027-02-28'],
  ['yearly', '2024-02-29', '2027-02-28'],
])('finds when a %s charge from %s comes next', (cadence, day, expected) => {
  expect(nextDate(day, cadence, '2026-12-23')).toBe(expected)
})
