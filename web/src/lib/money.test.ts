import { describe, expect, it } from 'vitest'
import { formatMoney, isNegative, isZero } from '@/lib/money'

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
