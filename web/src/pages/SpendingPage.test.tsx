import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { makeSpendingReport } from '@/test/fixtures'
import { pick, renderRoute } from '@/test/render'

const table = async () => within(await screen.findByRole('table'))

it('links every amount to its transactions', async () => {
  const { api } = renderRoute('/spending')
  const report = await table()
  expect(api.callsTo('GET /reports/spending')[0]?.query).toEqual({ from: '2026-07', to: '2026-12' })
  const link = report.getByRole('link', { name: 'Groceries, November 2026: $390.00' })
  expect(link).toHaveTextContent('$390')
  expect(link).toHaveAttribute('href', '/activity?category=1&from=2026-11-01&to=2026-11-30')
  expect(report.getByRole('link', { name: 'No category, November 2026: $20.00' })).toHaveAttribute(
    'href',
    '/activity?category=none&from=2026-11-01&to=2026-11-30',
  )
  expect(report.getByRole('row', { name: /^All spending/ })).toHaveTextContent('$5,528$1,860')
})

it('changes the months and keeps the choice in the address', async () => {
  const { api, router, user } = renderRoute('/spending')
  await table()
  await pick(user, screen.getByRole('combobox', { name: 'Months to show' }), 'Last year')
  await waitFor(() => expect(router.state.location.search).toEqual({ range: 'last-year' }))
  await waitFor(() => expect(api.callsTo('GET /reports/spending')).toHaveLength(2))
  expect(api.callsTo('GET /reports/spending')[1]?.query).toEqual({ from: '2025-01', to: '2025-12' })
})

it('says so when nothing was spent', async () => {
  renderRoute('/spending', { 'GET /reports/spending': makeSpendingReport({ rows: [] }) })
  expect(await screen.findByText('Nothing was spent in these months')).toBeVisible()
})
