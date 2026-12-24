import { expect, it } from 'vitest'
import { matchesPattern, steadyPart } from '@/lib/rules'
import { makeTransaction } from '@/test/fixtures'

it('keeps the part of a description before numbers that change', () => {
  expect(steadyPart('GRN MKT 0088 12/04')).toBe('GRN MKT')
  expect(steadyPart('  City Gym ')).toBe('City Gym')
  expect(steadyPart('EMPLOYER INC\nDIRECT DEPOSIT')).toBe('EMPLOYER INC')
  expect(steadyPart('OAK RENTALS  WEB')).toBe('OAK RENTALS')
  expect(steadyPart('')).toBe('')
  expect(steadyPart('7-ELEVEN 3312')).toBe('7-ELEVEN 3312')
})

it('matches without regard to case', () => {
  const row = makeTransaction({ merchant: 'Blue Door Coffee', description: 'BLUEDOOR 11' })
  const matches = (
    field: 'merchant' | 'description',
    match: 'equals' | 'contains' | 'starts_with',
    value: string,
  ) => matchesPattern({ field, match, value }, row)
  expect(matches('merchant', 'equals', 'blue door coffee')).toBe(true)
  expect(matches('merchant', 'equals', 'blue door')).toBe(false)
  expect(matches('merchant', 'starts_with', 'blue')).toBe(true)
  expect(matches('merchant', 'starts_with', 'door')).toBe(false)
  expect(matches('description', 'contains', 'door')).toBe(true)
  expect(
    matchesPattern(
      { field: 'merchant', match: 'contains', value: 'gym' },
      makeTransaction({ merchant: null, description: 'CITY GYM 22' }),
    ),
  ).toBe(true)
})
