import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { failWith, neverAnswers, type Routes } from '@/test/api'
import {
  makeAccount,
  makeBank,
  makeBudgetMonth,
  makeDashboard,
  makeRun,
  makeSeries,
  makeTransaction,
  noBudget,
  session,
} from '@/test/fixtures'
import { renderRoute } from '@/test/render'

const PAGES = [
  { path: '/', title: 'Overview', needs: 'GET /dashboard', shows: '$1,284.20' },
  { path: '/review', title: 'Review', needs: 'GET /transactions', shows: 'Blue Door Coffee' },
  { path: '/activity', title: 'Activity', needs: 'GET /transactions', shows: 'Blue Door Coffee' },
  { path: '/budgets', title: 'Budgets', needs: 'GET /budgets', shows: 'Groceries' },
  { path: '/recurring', title: 'Recurring', needs: 'GET /recurring', shows: 'Streamly' },
  { path: '/accounts', title: 'Accounts', needs: 'GET /accounts', shows: 'Everyday Checking' },
  {
    path: '/accounts/1/import',
    title: 'Import a CSV file',
    needs: 'GET /accounts',
    shows: 'Everyday Checking',
  },
  { path: '/categories', title: 'Categories', needs: 'GET /categories', shows: 'Groceries' },
]

const main = () => within(screen.getByRole('main'))

describe.each(PAGES)('$path', ({ path, title, needs, shows }) => {
  it('says it is loading while it waits', async () => {
    renderRoute(path, { [needs]: neverAnswers })
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeVisible()
    expect(main().getByText('Loading')).toBeInTheDocument()
  })

  it('explains a failure, then shows its content after a retry', async () => {
    const { api, user } = renderRoute(path, { [needs]: failWith(500) })
    expect(await screen.findByRole('alert')).toHaveTextContent('The database is resting.')
    expect(main().queryByText(shows)).not.toBeInTheDocument()

    api.answer(renderedAgain(needs))
    await user.click(main().getByRole('button', { name: 'Try again' }))
    expect(await main().findByText(shows)).toBeVisible()
    expect(main().queryByRole('alert')).not.toBeInTheDocument()
    expect(document.title).toBe(`${title} - Tally`)
  })
})

function renderedAgain(route: string): Routes {
  const answers: Routes = {
    'GET /dashboard': makeDashboard(),
    'GET /transactions': { items: [makeTransaction()], next_cursor: null },
    'GET /budgets': makeBudgetMonth(),
    'GET /recurring': [makeSeries()],
    'GET /accounts': [makeAccount()],
    'GET /categories': [{ ...noBudget, id: 1, name: 'Groceries', kind: 'expense' }],
  }
  return { [route]: answers[route] ?? {} }
}

describe('empty pages say what to do next', () => {
  it.each([
    [
      '/',
      {
        'GET /dashboard': makeDashboard({ net_worth: null, net_worth_history: [], cash_flow: [] }),
      },
      'Add an account to get started',
    ],
    [
      '/',
      {
        'GET /dashboard': makeDashboard({ cash_flow: [], bills_due: [], left_to_spend: null }),
      },
      'No spending to show yet',
    ],
    ['/review', { 'GET /transactions': { items: [], next_cursor: null } }, "You're all caught up"],
    ['/activity', { 'GET /transactions': { items: [], next_cursor: null } }, 'No transactions yet'],
    [
      '/budgets',
      { 'GET /budgets': makeBudgetMonth({ categories: [noBudget] }) },
      /No budgets for December 2026/,
    ],
    ['/recurring', { 'GET /recurring': [] }, 'No recurring charges found yet'],
    ['/accounts', { 'GET /accounts': [] }, 'No accounts yet'],
    ['/categories', { 'GET /rules': [] }, /No rules yet/],
  ] satisfies [string, Routes, string | RegExp][])('%s', async (path, routes, message) => {
    renderRoute(path, routes)
    expect(await screen.findByText(message)).toBeVisible()
  })
})

it('sums up the month on the overview', async () => {
  renderRoute('/')
  expect(await screen.findByText('left to spend')).toBeVisible()
  expect(main().getByText('$96.00 under the expected pace, with 8 days to go.')).toBeVisible()
  expect(
    main().getByText('$1,675.99 of bills still due in your budgets will put you $391.79 over.'),
  ).toBeVisible()
  expect(main().getByText(/\$35\.00 was spent outside your budgets/)).toBeVisible()
  const items = main()
    .getAllByRole('listitem')
    .map((item) => item.textContent)
  expect(items).toEqual(
    expect.arrayContaining([
      'Dining out is $90.00 ahead of the same days last month ($190.00, up from $100.00).',
      'Streamly went up from $12.99 to $15.99.',
      'City GymExpected Dec 20, not seen yet$40.00',
      'StreamlyDec 28$15.99',
    ]),
  )
  const flow = await main().findByRole('table', { name: 'Cash flow by month' })
  expect(within(flow).getByRole('row', { name: /December 2026/ })).toHaveTextContent('+$2,274.00')
  expect(main().getByText('$18,250.75')).toBeVisible()
})

it('invites a budget when there are none', async () => {
  renderRoute('/', { 'GET /dashboard': makeDashboard({ left_to_spend: null }) })
  expect(await screen.findByText('spent so far')).toBeVisible()
  expect(main().getByText('spent so far').parentElement).toHaveTextContent('$1,926.00')
  expect(main().getByRole('link', { name: 'Set a budget' })).toHaveAttribute('href', '/budgets')
})

it('keeps old numbers on screen when a refresh fails', async () => {
  const { api, user } = renderRoute('/recurring', { 'PATCH /recurring/2': makeSeries() })
  await user.click(await screen.findByRole('button', { name: 'Edit Streamly' }))
  const dismiss = await screen.findByRole('button', { name: 'Not recurring' })
  api.answer({ 'GET /recurring': failWith(500) })
  await user.click(dismiss)
  expect(await main().findByRole('alert')).toHaveTextContent('These numbers may be out of date.')
  expect(main().getByText('Streamly')).toBeVisible()
})

it('groups recurring charges by whether they are due, stopped, or dismissed', async () => {
  renderRoute('/recurring', {
    'GET /recurring': [
      makeSeries({ previous_amount: '-12.99', price_changed_on: '2026-11-28' }),
      makeSeries({ id: 3, merchant: 'Old Paper', status: 'ended' }),
      makeSeries({ id: 4, merchant: 'Corner Shop', dismissed: true }),
    ],
  })
  const due = (await screen.findByText('Streamly')).closest('li')
  expect(due).toHaveTextContent('Dec 28 (in 5 days)')
  expect(due).toHaveTextContent('Up from $12.99 on Nov 28, 2026')
  const group = (name: string) => screen.getByRole('heading', { name }).closest('section')
  expect(group('Stopped')).toHaveTextContent('Old Paper')
  expect(group('Not recurring')).toHaveTextContent('Corner Shop')
  expect(screen.getByRole('button', { name: 'Restore Corner Shop' })).toBeVisible()
})

it('separates what you have from what you owe, and reports failed syncs', async () => {
  renderRoute('/accounts', {
    'GET /accounts': [
      makeAccount(),
      makeAccount({ id: 2, name: 'Travel Card', type: 'credit', is_liability: true }),
      makeAccount({ id: 3, name: 'Old Savings', closed_at: '2026-06-01', plaid_item_id: 7 }),
    ],
    'GET /plaid/items': {
      items: [makeBank({ status: 'login_required', last_synced_at: null })],
      recorded_count: 1,
      limit: 10,
    },
    'GET /sync/runs': [makeRun({ status: 'failed', error: 'The login expired.' })],
  })
  await screen.findByText('Travel Card')
  const group = (name: string) => screen.getByRole('heading', { name }).closest('section')
  expect(group('What you have')).toHaveTextContent('Everyday Checking')
  expect(group('What you owe')).toHaveTextContent('Travel Card')
  expect(group('Hidden and closed')).toHaveTextContent('Old Savings')
  expect(await screen.findByText('Failed. The login expired.')).toBeVisible()
  expect(await screen.findByRole('button', { name: 'Log in again' })).toBeEnabled()
  // The bank's own row says it, so the warning from the other pages stays away.
  expect(screen.queryByRole('link', { name: 'Fix it in Accounts' })).not.toBeInTheDocument()
})

it.each([
  [
    'login_required' as const,
    /needs you to log in again\. It hasn't updated yet\./,
    'Fix it in Accounts',
  ],
  ['error' as const, /couldn't update\..*Tally will try again\./, 'See Accounts'],
])('warns on other pages when a bank stops updating: %s', async (status, text, link) => {
  renderRoute('/categories', {
    'GET /plaid/items': {
      items: [makeBank({ status, last_synced_at: null })],
      recorded_count: 1,
      limit: 10,
    },
  })
  const problem = await screen.findByRole('link', { name: link })
  expect(problem.parentElement).toHaveTextContent(text)
})

it('searches activity after a pause in typing and can clear the filters', async () => {
  const { api, user, router } = renderRoute('/activity')
  await screen.findByText('Blue Door Coffee')
  api.answer({ 'GET /transactions': { items: [], next_cursor: null } })
  await user.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'zebra')
  expect(await screen.findByText('Nothing matches these filters')).toBeVisible()
  const searches = api.callsTo('GET /transactions').map(({ query }) => query.search)
  expect(searches).toEqual([undefined, 'zebra'])

  await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'Clear filters' }))
  await waitFor(() => expect(router.state.location.search).toEqual({}))
  expect(screen.getByRole('searchbox')).toHaveValue('')
})

it('loads more activity from where the last page ended', async () => {
  const { user } = renderRoute('/activity', {
    'GET /transactions': ({ query }) =>
      query.cursor === '2026-12-22_1'
        ? { items: [makeTransaction({ id: 2, merchant: 'Older Shop' })], next_cursor: null }
        : { items: [makeTransaction()], next_cursor: '2026-12-22_1' },
  })
  await user.click(await screen.findByRole('button', { name: 'Show more' }))
  expect(await screen.findByText('Older Shop')).toBeVisible()
  expect(screen.getByText('Blue Door Coffee')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
})

it('refuses to import into an account that a bank keeps up to date', async () => {
  renderRoute('/accounts/1/import', { 'GET /accounts': [makeAccount({ plaid_item_id: 7 })] })
  expect(await screen.findByText(/can only go into an account you added yourself/)).toBeVisible()
  expect(screen.queryByLabelText(/CSV file/)).not.toBeInTheDocument()
})

it('shows a way back from an unknown address', async () => {
  renderRoute('/nowhere')
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Go to the overview' })).toHaveAttribute('href', '/')
})

it.each([
  ['/?month=foo', 'Overview'],
  ['/budgets?month=foo', 'Budgets'],
  ['/activity?from=2026-13-40&account=abc&other=1', 'Activity'],
  ['/settings?section=nowhere', 'Settings'],
])('ignores mistakes in the address %s', async (path, title) => {
  renderRoute(path)
  expect(await screen.findByRole('heading', { name: title, level: 1 })).toBeVisible()
  expect(screen.queryByText('Something went wrong here')).not.toBeInTheDocument()
  if (title === 'Activity') {
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  }
})

it('opens the current month when the address asks for a later one', async () => {
  renderRoute('/?month=2031-05')
  expect(await screen.findByRole('button', { name: /^December 2026/ })).toBeVisible()
})

it('sums up an earlier month using only budgeted spending', async () => {
  renderRoute('/?month=2026-10', {
    'GET /dashboard': makeDashboard({ month: '2026-10', is_current: false }),
  })
  expect(await screen.findByText('$1,715.80 spent from your budgets.')).toBeVisible()
  expect(main().getByText(/ahead of September \(/)).toBeVisible()
})

it('does not rewrite an amount while it is being typed', async () => {
  const { user, router } = renderRoute('/activity')
  await user.click(await screen.findByRole('button', { name: /^Filters/ }))
  const min = screen.getByLabelText('At least')
  await user.type(min, '12.')
  await waitFor(() => expect(router.state.location.search).toEqual({ min: '12' }))
  await user.type(min, '50')
  expect(min).toHaveValue('12.50')
  await waitFor(() => expect(router.state.location.search).toEqual({ min: '12.50' }))
})

it('reloads its numbers when a new day starts', async () => {
  const { api, client } = renderRoute('/')
  await screen.findByText('left to spend')
  const before = api.callsTo('GET /dashboard').length
  api.answer({ 'GET /auth/session': { ...session, today: '2026-12-24' } })
  await client.refetchQueries({ queryKey: ['session'] })
  await waitFor(() => expect(api.callsTo('GET /dashboard').length).toBeGreaterThan(before))
})

it('says so when the banks cannot be loaded', async () => {
  renderRoute('/accounts', { 'GET /plaid/items': failWith(500) })
  const banks = (await screen.findByRole('heading', { name: 'Connected banks' })).closest('section')
  expect(banks).toHaveTextContent('The database is resting.')
})
