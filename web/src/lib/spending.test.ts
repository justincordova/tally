import { expect, it } from 'vitest'
import { monthsIn, readSpendingRange } from '@/lib/spending'

it('covers whole months up to the current one', () => {
  expect(monthsIn('6-months', '2026-03')).toEqual({ from: '2025-10', to: '2026-03' })
  expect(monthsIn('12-months', '2026-12')).toEqual({ from: '2026-01', to: '2026-12' })
  expect(monthsIn('this-year', '2026-03')).toEqual({ from: '2026-01', to: '2026-03' })
  expect(monthsIn('last-year', '2026-03')).toEqual({ from: '2025-01', to: '2025-12' })
})

it('ignores a range it does not know', () => {
  expect(readSpendingRange({ range: 'forever' })).toEqual({})
  expect(readSpendingRange({ range: 'last-year' })).toEqual({ range: 'last-year' })
})
