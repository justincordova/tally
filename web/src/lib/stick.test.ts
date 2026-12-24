import { expect, test } from 'vitest'
import { cutPieces } from '@/lib/stick'

const sum = (widths: number[]) => widths.reduce((total, width) => total + width, 0)

test('pieces are as long as what was spent', () => {
  expect(cutPieces(['75.00', '25.00'], 100)).toEqual([75, 25])
})

test('small purchases share a piece, and none is lost', () => {
  const widths = cutPieces(['50.00', ...Array<string>(20).fill('1.00'), '30.00', '0.50'], 100)
  expect(widths.length).toBeLessThan(6)
  expect(sum(widths)).toBeCloseTo(100)
})

test('an unused budget is left whole', () => {
  expect(cutPieces([], 0)).toEqual([])
  expect(cutPieces(['10.00'], 0)).toEqual([])
})
