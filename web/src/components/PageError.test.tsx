import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PageError } from '@/components/PageError'
import { renderRoute } from '@/test/render'
import { vi } from 'vitest'

it('says what happened and offers a reload', () => {
  render(<PageError error={new Error('x is not a function')} />)
  expect(screen.getByRole('alert')).toHaveTextContent('Your data is safe.')
  expect(screen.getByRole('button', { name: 'Reload Tally' })).toBeVisible()
  expect(screen.getByText('x is not a function')).toBeInTheDocument()
})

it('keeps the menu working when one page crashes', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // An answer the page can't draw, as after an update that changed the API.
  const { user } = renderRoute('/budgets', { 'GET /budgets': { month: '2026-12' } })
  expect(await screen.findByText('Something went wrong here')).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'Recurring' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Recurring' })).toBeVisible()
  vi.restoreAllMocks()
})
