import { expect, it } from 'vitest'
import { addMonths, formatDay, isDay, isMonth, monthOf, relativeDay } from '@/lib/dates'

it('keeps calendar days stable in every timezone', () => {
  expect(formatDay('2026-03-01')).toBe('Mar 1')
})

it('moves between months across years', () => {
  expect(addMonths('2026-12', 1)).toBe('2027-01')
  expect(addMonths('2026-01', -1)).toBe('2025-12')
  expect(monthOf('2026-12-23')).toBe('2026-12')
})

it('describes days relative to today', () => {
  expect(relativeDay('2026-12-23', '2026-12-23')).toBe('today')
  expect(relativeDay('2027-01-01', '2026-12-23')).toBe('in 9 days')
})

it('rejects dates and months a URL could get wrong', () => {
  expect(isDay('2026-13-40')).toBe(false)
  expect(isDay('2026-02-31')).toBe(false)
  expect(isDay('2028-02-29')).toBe(true)
  expect(isMonth('2026-13')).toBe(false)
  expect(isMonth('2026-12')).toBe(true)
})
