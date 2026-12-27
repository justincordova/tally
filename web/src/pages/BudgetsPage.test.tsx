import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { failWith } from '@/test/api'
import { groceries, makeBudget, makeBudgetMonth, noBudget, overBudget } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

const main = () => within(screen.getByRole('main'))

it('says in words how much is left or over', async () => {
  renderRoute('/budgets', {
    'GET /budgets': makeBudgetMonth({
      categories: [
        makeBudget({ rollover: true, carry: '50.00', available: '450.00', left: '92.00' }),
        { ...overBudget, carry: '-20.00' },
        noBudget,
      ],
    }),
  })
  const groceries = await screen.findByRole('link', { name: /^Groceries/ })
  expect(groceries).toHaveTextContent('$92.00 left')
  expect(groceries).toHaveTextContent('$358.00 of $450.00, including $50.00 left over')
  expect(main().getByRole('link', { name: /^Dining out/ })).toHaveTextContent('$18.00 over')
  expect(main().getByRole('link', { name: /^Dining out/ })).toHaveTextContent(
    ', after $20.00 overspent in November',
  )
  expect(main().getByText(/spent of/)).toHaveTextContent('$476.00 spent of $500.00')
  expect(main().getByText('$24.00')).toBeInTheDocument()
  expect(main().getByText('left in your budgets')).toBeVisible()
  expect(main().getByText('Rent').closest('li')).toHaveTextContent('$1,450.00')
})

it('changes a budget and shows the new amount left', async () => {
  const { api, user } = renderRoute('/budgets')
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Groceries budget' }))
  expect(dialog.getByText('Changes apply from December 2026 on.')).toBeVisible()
  const amount = dialog.getByLabelText('Amount each month')
  expect(amount).toHaveValue('400.00')

  const save = dialog.getByRole('button', { name: 'Save budget' })
  await user.clear(amount)
  await user.type(amount, '-5')
  expect(save).toBeDisabled()

  const changed = makeBudgetMonth({
    categories: [makeBudget({ budget: '1200.00', available: '1200.00', left: '842.00' })],
  })
  api.answer({ 'PUT /budgets/1': changed, 'GET /budgets': changed })
  await user.clear(amount)
  await user.type(amount, '$1,200')
  await user.click(save)

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.callsTo('PUT /budgets/1')[0]?.body).toEqual({ month: '2026-12', amount: '1200' })
  expect(screen.getByRole('link', { name: /^Groceries/ })).toHaveTextContent('$842.00 left')
})

it('offers the usual spending as the amount', async () => {
  const { api, user } = renderRoute('/budgets', {
    'GET /budgets': makeBudgetMonth({ categories: [makeBudget({ recent_average: '362.40' })] }),
    'PUT /budgets/1': makeBudgetMonth(),
  })
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  expect(await screen.findByText(/You usually spend \$362\.40 a month\./)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Use this' }))
  await user.click(screen.getByRole('button', { name: 'Save budget' }))
  await waitFor(() => expect(api.callsTo('PUT /budgets/1')).toHaveLength(1))
  expect(api.callsTo('PUT /budgets/1')[0]?.body).toEqual({ month: '2026-12', amount: '362.40' })
})

it.each([true, false])('stops budgeting and undoes it, own amount: %s', async (set_this_month) => {
  const { api, user } = renderRoute('/budgets', {
    'GET /budgets': makeBudgetMonth({ categories: [makeBudget({ set_this_month })] }),
    'PUT /budgets/1': makeBudgetMonth(),
    'DELETE /budgets/1': makeBudgetMonth(),
  })
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  await user.click(await screen.findByRole('button', { name: 'Stop budgeting' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.callsTo('PUT /budgets/1')[0]?.body).toEqual({ month: '2026-12', amount: null })

  await user.click(await screen.findByRole('button', { name: 'Undo' }))
  if (set_this_month) {
    await waitFor(() => expect(api.callsTo('PUT /budgets/1')).toHaveLength(2))
    expect(api.callsTo('PUT /budgets/1')[1]?.body).toEqual({ month: '2026-12', amount: '400.00' })
  } else {
    // An amount from an earlier month must keep following that month.
    await waitFor(() => expect(api.callsTo('DELETE /budgets/1')).toHaveLength(1))
    expect(api.callsTo('PUT /budgets/1')).toHaveLength(1)
  }
})

it('asks before dropping what was carried over', async () => {
  const carrying = makeBudget({ rollover: true, carry: '50.00', available: '450.00' })
  const { api, user } = renderRoute('/budgets', {
    'GET /budgets': makeBudgetMonth({ categories: [carrying] }),
    'PATCH /categories/1': groceries,
  })
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  const carryOver = await screen.findByRole('switch', { name: /^Carry over/ })
  await user.click(carryOver)
  expect(screen.getByText(/This drops the \$50\.00 left over/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Keep it' }))
  expect(carryOver).toBeChecked()
  expect(api.callsTo('PATCH /categories/1')).toEqual([])
  await user.click(carryOver)
  await user.click(screen.getByRole('button', { name: 'Turn off' }))
  await waitFor(() => expect(api.callsTo('PATCH /categories/1')).toHaveLength(1))
  expect(api.callsTo('PATCH /categories/1')[0]?.body).toEqual({ rollover: false })
})

it('keeps the dialog open and says why when a budget is not saved', async () => {
  const { user } = renderRoute('/budgets', { 'PUT /budgets/1': failWith(500) })
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  await user.click(await screen.findByRole('button', { name: 'Save budget' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(await dialog.findByRole('alert')).toHaveTextContent('The database is resting.')
})

it('edits the month on screen, not the current one', async () => {
  const { api, user } = renderRoute('/budgets', {
    'GET /budgets': ({ query }) => makeBudgetMonth({ month: query.month }),
    'PUT /budgets/3': makeBudgetMonth(),
  })
  await screen.findByRole('button', { name: 'Edit budget for Groceries' })
  // Next month can be planned, but nothing beyond it.
  await user.click(screen.getByRole('button', { name: 'Next month' }))
  expect(await screen.findByText('January 2027')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Next month' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await user.click(screen.getByRole('button', { name: 'Previous month' }))
  expect(await screen.findByText('December 2026')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Previous month' }))
  expect(await screen.findByText('November 2026')).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Set budget for Rent' }))
  await user.type(await screen.findByLabelText('Amount each month'), '1500{Enter}')
  await waitFor(() => expect(api.callsTo('PUT /budgets/3')).toHaveLength(1))
  expect(api.callsTo('PUT /budgets/3')[0]?.body).toEqual({ month: '2026-11', amount: '1500' })
})

it('says what is wrong with an amount it cannot read', async () => {
  const { user } = renderRoute('/budgets')
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  const amount = await screen.findByRole('textbox', { name: /Amount each month/ })
  await user.type(amount, 'x')
  await user.tab()
  expect(amount).toHaveAccessibleDescription('Enter an amount like 1,200.50.')
})

it('sets one budget after another without closing', async () => {
  const other = { ...noBudget, category_id: 5, name: 'Repairs', recent_average: '64.00' }
  const { api, user } = renderRoute('/budgets', {
    'GET /budgets': makeBudgetMonth({ categories: [noBudget, other] }),
    'PUT /budgets/3': makeBudgetMonth(),
  })
  expect((await screen.findByText('Repairs')).closest('li')).toHaveTextContent('usually $64.00')
  await user.click(screen.getByRole('button', { name: 'Set budget for Rent' }))
  await user.type(await screen.findByLabelText('Amount each month'), '1450')
  await user.click(screen.getByRole('button', { name: 'Save and next' }))
  expect(await screen.findByRole('dialog', { name: 'Repairs budget' })).toBeVisible()
  expect(screen.getByLabelText('Amount each month')).toHaveValue('')
  expect(screen.queryByRole('button', { name: 'Save and next' })).not.toBeInTheDocument()
  expect(api.callsTo('PUT /budgets/3')).toHaveLength(1)
})

it('links a planned month to the months before it', async () => {
  renderRoute('/budgets?month=2027-01', { 'GET /budgets': makeBudgetMonth({ month: '2027-01' }) })
  const link = await screen.findByRole('link', { name: /^Groceries/ })
  expect(link).toHaveAttribute('href', expect.stringMatching(/from=2026-10-01.*to=2026-12-31/))
})

it('reports a failed save after the dialog was closed', async () => {
  let fail = () => {}
  const { user } = renderRoute('/budgets', {
    'PUT /budgets/1': () =>
      new Promise((resolve) => {
        fail = () => resolve(new Response('{"detail":"Not saved."}', { status: 500 }))
      }),
  })
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  await user.click(await screen.findByRole('button', { name: 'Save budget' }))
  await user.click(screen.getByRole('button', { name: 'Close' }))
  fail()
  expect(await screen.findByText('Not saved.')).toBeVisible()
})

it.each([
  ['4300.00', /add up to \$450\.00 a month, \$3,850\.00 less than you usually bring in/],
  ['400.00', /add up to \$450\.00 a month, \$50\.00 more than you usually bring in/],
])('compares the budgets with a usual income of %s', async (average_income, text) => {
  const categories = [makeBudget({ budget: '450.00' }), noBudget]
  renderRoute('/budgets', { 'GET /budgets': makeBudgetMonth({ average_income, categories }) })
  await screen.findByText('left in your budgets')
  expect(main().getByText(/Your budgets add up/)).toHaveTextContent(text)
})

it('changes one month and goes back to the old amount after it', async () => {
  const { api, user } = renderRoute('/budgets', { 'PUT /budgets/1': makeBudgetMonth() })
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  await user.click(await screen.findByRole('switch', { name: /^Only for December/ }))
  const amount = screen.getByLabelText('Amount each month')
  await user.clear(amount)
  await user.type(amount, '600{Enter}')
  await waitFor(() => expect(api.callsTo('PUT /budgets/1')).toHaveLength(1))
  expect(api.callsTo('PUT /budgets/1')[0]?.body).toEqual({
    month: '2026-12',
    amount: '600',
    only_this_month: true,
  })
})

it('starts several budgets from usual spending', async () => {
  const usual = (id: number, name: string, recent_average: string | null) => ({
    ...noBudget,
    category_id: id,
    name,
    recent_average,
  })
  const { api, user } = renderRoute('/budgets', {
    'GET /budgets': makeBudgetMonth({
      categories: [
        usual(1, 'Groceries', '412.31'),
        usual(2, 'Dining out', '90.00'),
        usual(3, 'Rent', '1450.00'),
        usual(9, 'Pets', null),
      ],
    }),
    'POST /budgets': makeBudgetMonth(),
  })
  await user.click(await screen.findByRole('button', { name: 'Start from usual spending' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByLabelText('Groceries')).toHaveValue('413.00')
  expect(dialog.queryByLabelText('Pets')).not.toBeInTheDocument()
  await user.clear(dialog.getByLabelText('Dining out'))
  await user.clear(dialog.getByLabelText('Rent'))
  await user.type(dialog.getByLabelText('Rent'), 'lots')
  expect(dialog.getByRole('button', { name: 'Save 1 budget' })).toBeDisabled()
  await user.clear(dialog.getByLabelText('Rent'))
  await user.type(dialog.getByLabelText('Rent'), '1500')
  await user.click(dialog.getByRole('button', { name: 'Save 2 budgets' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.callsTo('POST /budgets')[0]?.body).toEqual({
    month: '2026-12',
    budgets: [
      { category_id: 3, amount: '1500' },
      { category_id: 1, amount: '413.00' },
    ],
  })
})

it('lists categories in use first and folds the rest away', async () => {
  const unused = { ...noBudget, category_id: 9, name: 'Pets', net_spending: '0.00' }
  renderRoute('/budgets', { 'GET /budgets': makeBudgetMonth({ categories: [unused, noBudget] }) })
  const link = await screen.findByRole('link', { name: /^Rent.*\$1,450\.00 spent/ })
  expect(link).toHaveAttribute('href', expect.stringMatching(/category=3.*from=2026-12-01/))
  expect(screen.getByText('1 category with nothing spent')).toBeVisible()
  expect(screen.getByText('Pets')).not.toBeVisible()
})

it('shows the bills a planned month already holds', async () => {
  const bill = {
    series_id: 1,
    category_id: 1,
    merchant: 'Insurer',
    date: '2027-01-05',
    amount: '-1200.00',
  }
  renderRoute('/budgets?month=2027-01', {
    'GET /budgets': makeBudgetMonth({ month: '2027-01', bills: [bill] }),
  })
  expect(await screen.findByText('Insurer, $1,200.00, due Jan 5')).toBeVisible()
})

it('puts back an amount that was for one month only', async () => {
  const once = makeBudget({ set_this_month: true, budget: '600.00', next_budget: '400.00' })
  const { api, user } = renderRoute('/budgets', {
    'GET /budgets': makeBudgetMonth({ categories: [once] }),
    'PUT /budgets/1': makeBudgetMonth(),
  })
  await user.click(await screen.findByRole('button', { name: 'Edit budget for Groceries' }))
  expect(await screen.findByRole('switch', { name: /^Only for December/ })).toBeChecked()
  expect(screen.getByText('Go back to $400.00 the month after.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Stop budgeting' }))
  await user.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.callsTo('PUT /budgets/1')).toHaveLength(3))
  expect(
    api
      .callsTo('PUT /budgets/1')
      .slice(1)
      .map(({ body }) => body),
  ).toEqual([
    { month: '2026-12', amount: '400.00' },
    { month: '2026-12', amount: '600.00', only_this_month: true },
  ])
})
