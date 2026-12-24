import { describe, expect, it } from 'vitest'
import { formatMoney, fromCents, isNegative, isZero, parseAmount, toCents } from '@/lib/money'

describe('formatMoney', () => {
  it('formats large decimal strings without losing cents', () => {
    expect(formatMoney('123456789012.34')).toBe('$123,456,789,012.34')
  })

  it('shows direction with a sign', () => {
    expect(formatMoney('-12.50')).toBe('\u2212$12.50')
    expect(formatMoney('12.50', { signed: true })).toBe('+$12.50')
    expect(formatMoney('-18.00', { absolute: true, whole: true })).toBe('$18')
  })
})

it('treats zero in any form as neither negative nor positive', () => {
  expect(isNegative('-0.00')).toBe(false)
  expect(isZero('0.00')).toBe(true)
  expect(isNegative('-0.01')).toBe(true)
})

it('converts to cents and back without rounding', () => {
  for (const amount of ['0.07', '-0.29', '1234.50', '-999999999999.99']) {
    expect(fromCents(toCents(amount))).toBe(amount)
  }
  expect(toCents('12')).toBe(1200)
})

it('reads amounts the way people type them', () => {
  expect(parseAmount('$1,200.5')).toBe('1200.5')
  expect(parseAmount('.5')).toBe('0.5')
  expect(parseAmount('12.')).toBe('12')
  expect(parseAmount('12.345')).toBeNull()
  expect(parseAmount('12,50')).toBeNull()
  expect(parseAmount('-1,234,567')).toBe('-1234567')
  expect(parseAmount('')).toBeNull()
})

it('shows currencies that have no ISO code instead of failing', () => {
  expect(formatMoney('-1200.5', {}, 'USDT')).toBe('\u22121,200.50 USDT')
})
