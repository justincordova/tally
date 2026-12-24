import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { makeDashboard } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

async function openChart() {
  const page = renderRoute('/')
  const strip = within(await screen.findByRole('region', { name: 'Spending by day' }))
  return { ...page, strip }
}

it('describes each day in words', async () => {
  const { strip } = await openChart()
  expect(strip.getAllByRole('link', { name: /day, December/ })).toHaveLength(31)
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
  const { api, user, strip } = await openChart()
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
  const { user, strip } = await openChart()
  const day = strip.getByRole('link', { name: /December 22: \$12\.50 spent/ })
  await user.pointer({ keys: '[TouchA]', target: day })
  expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  await user.click(strip.getByRole('link', { name: 'See transactions on Dec 22' }))
  expect(await screen.findByRole('heading', { name: 'Activity' })).toBeVisible()
})

it('says when more money came back than was spent', async () => {
  const dashboard = makeDashboard()
  const daily = dashboard.daily.map((day) =>
    day.date === '2026-12-22' ? { ...day, amount: '-20.00', budgeted: '-20.00' } : day,
  )
  renderRoute('/', { 'GET /dashboard': { ...dashboard, daily } })
  expect(
    await screen.findByRole('link', { name: 'Tuesday, December 22: $20.00 came back' }),
  ).toBeInTheDocument()
  expect(screen.getByText(/nothing spent.*\$1,430\.00 used so far/)).toBeInTheDocument()
})

it('marks the budget limit and pace, and shows all spending without budgets', async () => {
  const { api, client } = renderRoute('/')
  expect(await screen.findByText('$3,000.00 budget')).toBeInTheDocument()
  expect(screen.getByText('Expected pace')).toBeInTheDocument()

  const none = { available: null, left_to_spend: null, budgeted_spending: null }
  const daily = makeDashboard().daily.map((day) => ({ ...day, budgeted: null, expected: null }))
  api.answer({ 'GET /dashboard': makeDashboard({ ...none, daily }) })
  await client.refetchQueries({ queryKey: ['dashboard'] })
  expect(await screen.findByText(/\$1,462\.50 so far/)).toBeInTheDocument()
  expect(screen.queryByText('Expected pace')).not.toBeInTheDocument()
  expect(screen.queryByText('$3,000.00 budget')).not.toBeInTheDocument()
})
