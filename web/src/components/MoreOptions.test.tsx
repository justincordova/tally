import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Transaction } from '@/api/types'
import { transactionRoutes, type Routes } from '@/test/api'
import { makeSeries, makeTransaction } from '@/test/fixtures'
import { pick, renderRoute } from '@/test/render'

async function openOptions(fields: Partial<Transaction> = {}, routes: Routes = {}) {
  const transaction = makeTransaction(fields)
  const page = renderRoute('/activity', {
    ...transactionRoutes([transaction]),
    'GET /transactions/1': transaction,
    ...routes,
  })
  await page.user.click(await screen.findByRole('button', { name: /Blue Door Coffee/ }))
  await page.user.click(await screen.findByText('More options'))
  return page
}

const repeats = () => screen.getByRole('combobox', { name: 'Repeats' })

it('makes a charge a bill, starting from its own amount and date', async () => {
  const linked = makeTransaction({ recurring_series_id: 9 })
  const { api, user } = await openOptions(
    {},
    { 'POST /recurring': makeSeries({ id: 9, manual: true }) },
  )
  await pick(user, repeats(), 'Every month')
  expect(screen.getByLabelText('Amount')).toHaveValue('12.50')
  expect(screen.getByLabelText('Next due')).toHaveValue('2027-01-22')
  api.answer({ 'GET /transactions/1': linked })
  await user.click(screen.getByRole('button', { name: 'Save bill' }))
  await waitFor(() => expect(api.callsTo('POST /recurring')).toHaveLength(1))
  expect(api.callsTo('POST /recurring')[0]?.body).toEqual({
    transaction_id: 1,
    cadence: 'monthly',
    amount: '-12.50',
    next_date: '2027-01-22',
  })
  await waitFor(() => expect(screen.queryByLabelText('Next due')).not.toBeInTheDocument())
})

it.each([
  ['forgets a bill you set', true, 'DELETE /recurring/9'],
  ['stops counting a bill Tally found', false, 'PATCH /recurring/9'],
])('%s', async (_name, manual, route) => {
  const { api, user } = await openOptions(
    { recurring_series_id: 9 },
    { 'GET /recurring': [makeSeries({ id: 9, manual })], [route]: makeSeries({ id: 9 }) },
  )
  await waitFor(() => expect(repeats()).toHaveTextContent('Every month'))
  expect(screen.getByText('Next on Dec 28, 2026.')).toBeInTheDocument()
  await pick(user, repeats(), "Doesn't repeat")
  await waitFor(() => expect(api.callsTo(route)).toHaveLength(1))

  api.answer({ 'POST /recurring': makeSeries({ id: 9, manual }) })
  await screen.findByRole('button', { name: 'Undo' })
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  if (manual) {
    await waitFor(() => expect(api.callsTo('POST /recurring')).toHaveLength(1))
    expect(api.callsTo('POST /recurring')[0]?.body).toMatchObject({
      cadence: 'monthly',
      next_date: '2026-12-28',
    })
  } else {
    await waitFor(() => expect(api.callsTo(route)).toHaveLength(2))
    expect(api.callsTo(route)[1]?.body).toEqual({ dismissed: false })
  }
})

it('saves a changed date when the details are closed with Escape', async () => {
  const { api, user } = await openOptions()
  const day = screen.getByLabelText('Counts on')
  day.focus()
  fireEvent.change(day, { target: { value: '2027-01-01' } })
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(api.callsTo('PATCH /transactions/1')).toHaveLength(1))
  expect(api.callsTo('PATCH /transactions/1')[0]?.body).toEqual({ counted_on: '2027-01-01' })
})

it('counts a transaction on another day, and goes back to the bank date', async () => {
  const { api, user } = await openOptions()
  const day = screen.getByLabelText('Counts on')
  fireEvent.change(day, { target: { value: '2027-01-01' } })
  expect(api.callsTo('PATCH /transactions/1')).toEqual([])
  fireEvent.blur(day)
  await user.click(await screen.findByRole('button', { name: "Use the bank's date" }))
  await waitFor(() => expect(api.callsTo('PATCH /transactions/1')).toHaveLength(2))
  expect(api.callsTo('PATCH /transactions/1').map(({ body }) => body)).toEqual([
    { counted_on: '2027-01-01' },
    { counted_on: null },
  ])
})

it('only deletes transactions added by hand, after asking', async () => {
  const { api, user } = await openOptions({ source: 'manual' }, { 'DELETE /transactions/1': {} })
  await user.click(screen.getByRole('button', { name: 'Delete transaction' }))
  expect(api.callsTo('DELETE /transactions/1')).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Delete transaction' }))
  await waitFor(() => expect(api.callsTo('DELETE /transactions/1')).toHaveLength(1))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('offers no bill for money in and no delete for bank transactions', async () => {
  await openOptions({ amount: '40.00', category: null })
  expect(screen.queryByRole('combobox', { name: 'Repeats' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Delete transaction' })).not.toBeInTheDocument()
  expect(screen.getByText(/Paid back or refunded/)).toBeInTheDocument()
})

it("changes a known bill, starting from the bill's own amount and date", async () => {
  const series = makeSeries({ id: 9, next_date: '2026-12-28' })
  const { user } = await openOptions(
    { recurring_series_id: 9 },
    { 'GET /recurring': [series], 'POST /recurring': series },
  )
  await user.click(await screen.findByRole('button', { name: 'Change amount or date' }))
  expect(screen.getByLabelText('Next due')).toHaveValue('2026-12-28')
  expect(screen.getByLabelText('Amount')).toHaveValue(series.expected_amount.replace('-', ''))
})
