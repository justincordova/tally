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
  const button = await screen.findByRole('button', {
    name: 'Not recurring: Oak Rentals',
  })
  api.answer({ 'GET /recurring': [{ ...rent, dismissed: true }] })
  await user.click(button)
  await waitFor(() => expect(screen.queryByText('in a typical month')).not.toBeInTheDocument())
  expect(api.callsTo('PATCH /recurring/1')[0]?.body).toEqual({ dismissed: true })
})
