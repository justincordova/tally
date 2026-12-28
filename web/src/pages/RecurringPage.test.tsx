import { screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { makeSeries } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

const rent = makeSeries({
  id: 1,
  merchant: 'Oak Rentals',
  expected_amount: '-1450.00',
  monthly_amount: '-1450.00',
})
const domain = makeSeries({
  id: 3,
  merchant: 'Domain',
  cadence: 'yearly',
  expected_amount: '-120.00',
  monthly_amount: '-10.00',
})

it('adds up active charges by what they cost each month', async () => {
  const stopped = makeSeries({ id: 4, merchant: 'Old Gym', status: 'ended' })
  renderRoute('/recurring', { 'GET /recurring': [rent, domain, stopped] })
  expect(await screen.findByText('$1,460.00')).toBeInTheDocument()
  expect(screen.getByText('in a typical month')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Stopped' })).toBeVisible()
})

it('leaves a charge out of the total once it is not recurring', async () => {
  const { api, user } = renderRoute('/recurring', {
    'GET /recurring': [rent],
    'PATCH /recurring/1': { ...rent, dismissed: true },
  })
  await user.click(await screen.findByRole('button', { name: 'Edit Oak Rentals' }))
  const button = await screen.findByRole('button', { name: 'Not recurring' })
  api.answer({ 'GET /recurring': [{ ...rent, dismissed: true }] })
  await user.click(button)
  await waitFor(() => expect(screen.queryByText('in a typical month')).not.toBeInTheDocument())
  expect(api.callsTo('PATCH /recurring/1')[0]?.body).toEqual({ dismissed: true })
})

it('groups active charges by what this month still holds', async () => {
  renderRoute('/recurring', {
    'GET /recurring': [
      makeSeries({ id: 1, merchant: 'Streamly', last_date: '2026-11-28', next_date: '2026-12-28' }),
      makeSeries({
        id: 2,
        merchant: 'Oak Rentals',
        last_date: '2026-12-01',
        next_date: '2027-01-01',
      }),
      makeSeries({
        id: 3,
        merchant: 'Domain',
        cadence: 'quarterly',
        last_date: '2026-10-05',
        next_date: '2027-01-05',
      }),
    ],
  })
  const under = async (title: string) =>
    (await screen.findByRole('heading', { name: title })).closest('section')
  expect(await under('Still due this month')).toHaveTextContent('Streamly')
  expect(await under('Paid this month')).toHaveTextContent(/Oak Rentals.*Dec 1.*next Jan 1/)
  expect(await under('Later')).toHaveTextContent(/Domain.*Every 3 months/)
})

it('takes back "Not recurring" from the notice', async () => {
  const { api, user } = renderRoute('/recurring', {
    'GET /recurring': [rent],
    'PATCH /recurring/1': rent,
  })
  await user.click(await screen.findByRole('button', { name: 'Edit Oak Rentals' }))
  await user.click(await screen.findByRole('button', { name: 'Not recurring' }))
  expect(await screen.findByText('Oak Rentals no longer counts as a bill.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.callsTo('PATCH /recurring/1')).toHaveLength(2))
  expect(api.callsTo('PATCH /recurring/1')[1]?.body).toEqual({ dismissed: false })
})

it('marks charges Tally only just recognized', async () => {
  renderRoute('/recurring', { 'GET /recurring': [rent, { ...domain, is_new: true }] })
  const row = (await screen.findByText('Domain')).closest('li')
  expect(row).toHaveTextContent('Every year New')
  expect(screen.getByText('Oak Rentals').closest('li')).not.toHaveTextContent('New')
})

it('still offers Undo after leaving the page while it saves', async () => {
  let finish = () => {}
  const { user } = renderRoute('/recurring', {
    'GET /recurring': [rent],
    'PATCH /recurring/1': () => new Promise((resolve) => (finish = () => resolve(rent))),
  })
  await user.click(await screen.findByRole('button', { name: 'Edit Oak Rentals' }))
  await user.click(await screen.findByRole('button', { name: 'Not recurring' }))
  await user.click(screen.getAllByRole('link', { name: 'Budgets' })[0]!)
  await screen.findByRole('heading', { name: 'Budgets', level: 1 })
  finish()
  expect(await screen.findByText('Oak Rentals no longer counts as a bill.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible()
})

it('corrects a bill in place', async () => {
  const { api, user } = renderRoute('/recurring', {
    'GET /recurring': [rent],
    'PUT /recurring/1': rent,
  })
  await user.click(await screen.findByRole('button', { name: 'Edit Oak Rentals' }))
  const amount = await screen.findByLabelText('Amount')
  expect(amount).toHaveValue('1450.00')
  await user.clear(amount)
  expect(screen.getByRole('button', { name: 'Save bill' })).toBeDisabled()
  await user.type(amount, '1500')
  await user.click(screen.getByRole('button', { name: 'Save bill' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.callsTo('PUT /recurring/1')[0]?.body).toEqual({
    cadence: 'monthly',
    amount: '-1500',
    next_date: rent.next_date,
  })
})
