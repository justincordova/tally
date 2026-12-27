import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { NetWorthChart } from '@/components/Charts'

const points = [
  { date: '2026-12-01', amount: '1000.00' },
  { date: '2026-12-20', amount: '13500.00' },
]

it('waits for a week of history before drawing net worth', () => {
  render(
    <NetWorthChart points={[points[0]!, { date: '2026-12-03', amount: '9.00' }]} added="0.00" />,
  )
  expect(screen.getByText('A chart appears here after a week of history.')).toBeInTheDocument()
})

it('says how much of the change came from accounts added since', () => {
  const { rerender } = render(<NetWorthChart points={points} added="12000.00" />)
  expect(screen.getByText(/Up \$12,500\.00 since/)).toHaveTextContent(
    'Accounts you added since then make up +$12,000.00 of that.',
  )
  rerender(<NetWorthChart points={points} added="0.00" />)
  expect(screen.queryByText(/Accounts you added/)).not.toBeInTheDocument()
})
