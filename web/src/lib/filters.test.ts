import { expect, it } from 'vitest'
import { readActivitySearch, toApiFilters } from '@/lib/filters'

it('drops invalid values from a hand-edited URL', () => {
  expect(
    readActivitySearch({ q: 42, account: 'abc', from: '2026-99-01', status: 'nope', min: 'x' }),
  ).toEqual({ q: '42' })
})

it('turns a size range into signed amounts for each direction', () => {
  expect(toApiFilters({ direction: 'out', min: '20', max: '50' })).toMatchObject({
    amount_min: '-50',
    amount_max: '-20',
  })
  expect(toApiFilters({ direction: 'in', min: '20', max: '50' })).toMatchObject({
    amount_min: '20',
    amount_max: '50',
  })
})

it('sends no amount limits when none are chosen', () => {
  const filters = toApiFilters({ q: 'coffee' })
  expect(filters.amount_min).toBeUndefined()
  expect(filters.amount_max).toBeUndefined()
})
