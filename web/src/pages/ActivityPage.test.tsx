import { screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { transactionRoutes } from '@/test/api'
import { makeTransaction } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

async function openActivity() {
  const page = renderRoute('/activity', transactionRoutes([makeTransaction({ id: 1 })]))
  await page.user.click(await screen.findByRole('button', { name: 'Filters' }))
  return page
}

async function openDates() {
  const page = await openActivity()
  await page.user.click(screen.getByRole('button', { name: 'Dates: All dates' }))
  return page
}

it('filters by a ready-made date range', async () => {
  const { router, user } = await openDates()
  await user.click(screen.getByRole('button', { name: 'Last month' }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ from: '2026-11-01', to: '2026-11-30' }),
  )
  expect(screen.getByRole('button', { name: 'Dates: Last month' })).toBeVisible()
})

it('filters by two days picked in either order', async () => {
  const { router, user } = await openDates()
  await user.click(screen.getByRole('button', { name: /December 18/ }))
  expect(router.state.location.search).toEqual({})
  await user.click(screen.getByRole('button', { name: /December 3$/ }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ from: '2026-12-03', to: '2026-12-18' }),
  )
})

it('picks dates from the keyboard, across months', async () => {
  const { router, user } = await openDates()
  screen.getByRole('button', { name: /December 23/ }).focus()
  await user.keyboard('{PageUp}{Enter}{ArrowDown}{Enter}')
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ from: '2026-11-01', to: '2026-11-08' }),
  )
})

it('explains an amount it cannot read and keeps the text', async () => {
  const { router, user } = await openActivity()
  const min = screen.getByLabelText('At least')
  await user.type(min, '12.505')
  await user.tab()
  expect(min).toHaveValue('12.505')
  expect(min).toHaveAccessibleDescription('Enter an amount like 1,200.50.')
  expect(router.state.location.search).not.toEqual({ min: '12.505' })
})

it('keeps the keyboard in the calendar while choosing a month', async () => {
  const { user } = await openDates()
  await user.click(screen.getByRole('button', { name: /December 2026.*another month/ }))
  expect(screen.getByRole('button', { name: 'December 2026' })).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'October 2026' }))
  expect(screen.getByRole('button', { name: /October 1$/ })).toHaveFocus()
})

it('adds up what the filters match', async () => {
  const { api, router } = renderRoute('/activity', {
    'GET /transactions/summary': { count: 1240, spending: '5310.20', income: '40.00' },
  })
  await screen.findByRole('button', { name: 'Filters' })
  expect(api.callsTo('GET /transactions/summary')).toHaveLength(0)
  await router.navigate({ to: '/activity', search: { q: 'market', from: '2026-01-01' } })
  const totals = await screen.findByText('$5,310.20 spent, $40.00 received')
  expect(totals.parentElement).toHaveTextContent('in 1,240 transactions')
  expect(api.callsTo('GET /transactions/summary')[0]?.query).toEqual({
    search: 'market',
    date_from: '2026-01-01',
  })
})
