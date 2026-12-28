import { screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { failWith, transactionRoutes } from '@/test/api'
import { makeAccount, makeTransaction } from '@/test/fixtures'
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

it('keeps the open transaction in the address, so Back closes it', async () => {
  const { router, user } = renderRoute('/activity?q=door')
  await user.click(await screen.findByRole('button', { name: /Blue Door Coffee/ }))
  expect(await screen.findByRole('dialog', { name: 'Blue Door Coffee' })).toBeVisible()
  expect(router.state.location.search).toEqual({ q: 'door', open: 1 })
  router.history.back()
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(router.state.location.search).toEqual({ q: 'door' })

  await user.click(await screen.findByRole('button', { name: /Blue Door Coffee/ }))
  await user.click(await screen.findByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(router.state.location.search).toEqual({ q: 'door' })
})

it('opens a linked transaction that is not on the list', async () => {
  const { router, user } = renderRoute('/activity?open=8', {
    'GET /transactions/8': makeTransaction({ id: 8, merchant: 'Old Bookshop' }),
  })
  expect(await screen.findByRole('dialog', { name: 'Old Bookshop' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(router.state.location.search).toEqual({})
})

it('says why a linked transaction could not open', async () => {
  renderRoute('/activity?open=8', { 'GET /transactions/8': failWith(404, 'It is gone.') })
  const dialog = await screen.findByRole('dialog', { name: "This transaction couldn't open" })
  expect(dialog).toHaveTextContent('It is gone.')
})

it('follows a link inside the details to the filtered list', async () => {
  const { router, user } = renderRoute('/activity')
  await user.click(await screen.findByRole('button', { name: /Blue Door Coffee/ }))
  await user.click(await screen.findByRole('link', { name: 'See all from Blue Door Coffee' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(router.state.location.search).toEqual({ q: 'Blue Door Coffee' })
})

it('stays on the list when closing a link that Back returned to', async () => {
  const { router, user } = renderRoute('/activity?open=1')
  await user.click(await screen.findByRole('link', { name: 'See all from Blue Door Coffee' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await user.click(await screen.findByRole('button', { name: /Blue Door Coffee/ }))
  await screen.findByRole('dialog')
  router.history.back()
  await waitFor(() => expect(router.state.location.search).toEqual({ q: 'Blue Door Coffee' }))
  router.history.back()
  await waitFor(() => expect(router.state.location.search).toEqual({ open: 1 }))
  await user.click(await screen.findByRole('button', { name: 'Close' }))
  await waitFor(() => expect(router.state.location.search).toEqual({}))
  expect(router.state.location.pathname).toBe('/activity')
})

it('adds a transaction by hand, with a way to take it back', async () => {
  const { api, user } = renderRoute('/activity?add=true', {
    'POST /transactions': makeTransaction({ id: 8 }),
    'DELETE /transactions/8': {},
  })
  const amount = await screen.findByLabelText('Amount')
  await user.type(amount, '-18')
  await user.type(screen.getByLabelText('Name'), 'x{Enter}')
  expect(api.callsTo('POST /transactions')).toEqual([])
  await user.clear(screen.getByLabelText('Name'))
  await user.clear(amount)
  await user.type(amount, '18')
  await user.type(screen.getByLabelText('Name'), 'Farmers market')
  await user.click(screen.getByRole('button', { name: 'Add transaction' }))
  await waitFor(() => expect(api.callsTo('POST /transactions')).toHaveLength(1))
  expect(api.callsTo('POST /transactions')[0]?.body).toEqual({
    account_id: 1,
    amount: '-18',
    description: 'Farmers market',
    date: '2026-12-23',
    category_id: null,
    notes: '',
    change_balance: true,
  })
  expect(await screen.findByText('Farmers market was added.')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.callsTo('DELETE /transactions/8')).toHaveLength(1))
})

it('offers adding only when an account takes transactions by hand', async () => {
  const bank = makeAccount({ plaid_item_id: 7 })
  const { user } = renderRoute('/activity', { 'GET /accounts': [bank] })
  await screen.findByText('Blue Door Coffee')
  await user.click(screen.getByRole('button', { name: 'Filters' }))
  expect(screen.getByRole('link', { name: 'Export all as CSV' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument()
})

it('exports what the filters show', async () => {
  const { user } = renderRoute('/activity?q=coffee&min=5')
  await user.click(await screen.findByRole('button', { name: /^Filters/ }))
  expect(await screen.findByRole('link', { name: 'Export these as CSV' })).toHaveAttribute(
    'href',
    '/api/transactions/export?search=coffee&amount_min=5&either_direction=true',
  )
})

it('names the filters it arrived with, and clears them', async () => {
  const { router, user } = renderRoute('/activity?category=1&from=2026-12-01')
  const clear = await screen.findByRole('button', { name: 'Clear these filters' })
  await waitFor(() => expect(clear.parentElement).toHaveTextContent('Groceries'))
  expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument()
  await user.click(clear)
  await waitFor(() => expect(router.state.location.search).not.toHaveProperty('category'))
  expect(screen.queryByRole('button', { name: 'Clear these filters' })).not.toBeInTheDocument()
})
