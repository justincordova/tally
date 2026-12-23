import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderRoute } from '@/test/render'

async function openStrip() {
  const page = renderRoute('/')
  const strip = within(await screen.findByRole('region', { name: 'Spending by day' }))
  return { ...page, strip }
}

it('describes each day in words', async () => {
  const { strip } = await openStrip()
  expect(strip.getAllByRole('link')).toHaveLength(31)
  for (const name of [
    'Tuesday, December 1: $1,450.00 spent',
    'Wednesday, December 2: nothing spent',
    'Wednesday, December 23: nothing spent, City Gym $40.00 was due Dec 20',
    'Thursday, December 24: nothing due',
    'Monday, December 28: Streamly $15.99 due',
  ]) {
    expect(strip.getByRole('link', { name })).toBeInTheDocument()
  }
  expect(strip.getByRole('link', { current: 'date' })).toHaveAccessibleName(
    /^Wednesday, December 23/,
  )
})

it("opens a day's transactions", async () => {
  const { api, user, strip } = await openStrip()
  await user.click(strip.getByRole('link', { name: /December 22: \$12\.50 spent/ }))
  expect(await screen.findByRole('heading', { name: 'Activity' })).toBeVisible()
  await waitFor(() =>
    expect(api.callsTo('GET /transactions').at(-1)?.query).toMatchObject({
      date_from: '2026-12-22',
      date_to: '2026-12-22',
    }),
  )
  expect(screen.getByRole('button', { name: 'Dates: Dec 22, 2026' })).toBeVisible()
})

it('picks a day by touch, then opens it from a full-size link', async () => {
  const { user, strip } = await openStrip()
  const day = strip.getByRole('link', { name: /December 22: \$12\.50 spent/ })
  await user.pointer({ keys: '[TouchA]', target: day })
  expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  await user.click(strip.getByRole('link', { name: 'See transactions on Dec 22' }))
  expect(await screen.findByRole('heading', { name: 'Activity' })).toBeVisible()
})
