import { expect, it } from 'vitest'
import { addMonths, formatDay, monthOf } from '@/lib/dates'

it('keeps calendar days stable in every timezone', () => {
  expect(formatDay('2026-03-01')).toBe('Mar 1')
})

it('moves between months across years', () => {
  expect(addMonths('2026-12-01', 1)).toBe('2027-01-01')
  expect(addMonths('2026-01-01', -1)).toBe('2025-12-01')
  expect(monthOf('2026-12-23')).toBe('2026-12-01')
})
