import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Transaction } from '@/api/types'
import { failWith, neverAnswers, transactionRoutes, type Routes } from '@/test/api'
import {
  categories,
  dining,
  groceries,
  makeRule,
  makeTransaction,
  refTo,
  rent,
} from '@/test/fixtures'
import { renderRoute } from '@/test/render'

const coffee = makeTransaction({ id: 1, merchant: 'Blue Door Coffee' })
const market = makeTransaction({ id: 2, merchant: 'Green Market', amount: '-64.10' })
const books = makeTransaction({ id: 3, merchant: 'Page Turner Books', amount: '-18.00' })

const rows = () =>
  within(screen.getByRole('list', { name: 'Transactions to review' })).getAllByRole('listitem')
const row = (name: string) => {
  const found = rows().find((item) => item.textContent?.includes(name))
  if (!found) throw new Error(`${name} is not in the list`)
  return found
}
const names = () =>
  [coffee, market, books]
    .map(({ merchant }) => merchant ?? '')
    .filter((name) => screen.queryByRole('button', { name: `Mark ${name} reviewed` }))

/** The ids of every review that was taken back on the server. */
const undos = (api: ReturnType<typeof renderRoute>['api']) =>
  api
    .callsTo('POST /transactions/review')
    .map(({ body }) => body as { ids: number[]; reviewed?: boolean })
    .filter(({ reviewed }) => reviewed === false)
    .map(({ ids }) => ids)

/** Opens the inbox. The first row takes focus by itself. */
async function openInbox(
  transactions: Transaction[] = [coffee, market, books],
  routes: Routes = {},
) {
  const page = renderRoute('/review', { ...transactionRoutes(transactions), ...routes })
  await screen.findByRole('list', { name: 'Transactions to review' })
  await waitFor(() => expect(rows()[0]).toHaveFocus())
  return page
}

it('moves with the arrow keys, even from a button or after clicking empty space', async () => {
  const { user } = await openInbox()
  await user.keyboard('{ArrowDown}')
  expect(row('Green Market')).toHaveFocus()
  within(row('Green Market')).getByRole('button', { name: /^Mark/ }).focus()
  await user.keyboard('{ArrowDown}')
  expect(row('Page Turner Books')).toHaveFocus()
  await user.click(document.body)
  expect(document.body).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(row('Green Market')).toHaveFocus()
})

it('leaves the arrow keys to an open category menu', async () => {
  const { user } = await openInbox()
  await user.keyboard('c')
  const search = await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('{ArrowDown}')
  expect(search).toHaveFocus()
})

it('moves between rows with J and K and stops at the ends', async () => {
  const { user } = await openInbox()
  await user.keyboard('k')
  expect(row('Blue Door Coffee')).toHaveFocus()
  await user.keyboard('jj')
  expect(row('Page Turner Books')).toHaveFocus()
  await user.keyboard('j')
  expect(row('Page Turner Books')).toHaveFocus()
  await user.keyboard('k')
  expect(row('Green Market')).toHaveFocus()
})

it('removes a reviewed row before the server answers and moves focus on', async () => {
  const { api, user } = await openInbox(undefined, { 'POST /transactions/review': neverAnswers })
  await user.keyboard('j{Enter}')
  expect(names()).toEqual(['Blue Door Coffee', 'Page Turner Books'])
  expect(row('Page Turner Books')).toHaveFocus()

  await user.keyboard('{Enter}')
  expect(names()).toEqual(['Blue Door Coffee'])
  expect(row('Blue Door Coffee')).toHaveFocus()
  expect(api.callsTo('POST /transactions/review').map(({ body }) => body)).toEqual([
    { ids: [2] },
    { ids: [3] },
  ])
})

it('brings a row back with U', async () => {
  const { api, user } = await openInbox()
  await user.keyboard('{Enter}')
  expect(await screen.findByText('Marked as reviewed.')).toBeVisible()
  expect(names()).toEqual(['Green Market', 'Page Turner Books'])

  await user.keyboard('u')
  await waitFor(() =>
    expect(names()).toEqual(['Blue Door Coffee', 'Green Market', 'Page Turner Books']),
  )
  await waitFor(() => expect(undos(api)).toEqual([[1]]))
  expect(row('Green Market')).toHaveFocus()
})

it('brings every row back with the Undo in the notice', async () => {
  const { user } = await openInbox()
  await user.click(screen.getByRole('button', { name: 'Mark all 3 reviewed' }))
  expect(await screen.findByText('Marked 3 as reviewed.')).toBeVisible()
  expect(screen.getByText("You're all caught up")).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() =>
    expect(names()).toEqual(['Blue Door Coffee', 'Green Market', 'Page Turner Books']),
  )
  expect(screen.queryByText('Marked 3 as reviewed.')).not.toBeInTheDocument()
})

it('brings a row back and says why when a review fails', async () => {
  const { user } = await openInbox(undefined, { 'POST /transactions/review': failWith(500) })
  await user.keyboard('{Enter}')
  expect(await screen.findByText('The database is resting.')).toBeVisible()
  expect(names()).toEqual(['Blue Door Coffee', 'Green Market', 'Page Turner Books'])
  expect(screen.queryByText('Marked as reviewed.')).not.toBeInTheDocument()
})

it('excludes and includes a row with X', async () => {
  const { api, user } = await openInbox()
  await user.keyboard('x')
  await waitFor(() => expect(row('Blue Door Coffee')).toHaveTextContent('excluded'))
  await user.keyboard('x')
  await waitFor(() => expect(row('Blue Door Coffee')).not.toHaveTextContent('excluded'))
  expect(api.callsTo('PATCH /transactions/1').map(({ body }) => body)).toEqual([
    { excluded: true },
    { excluded: false },
  ])
})

it('changes a category with C without leaving the keyboard', async () => {
  const { user } = await openInbox()
  await user.keyboard('jc')
  const search = await screen.findByRole('combobox', { name: 'Search categories' })
  await waitFor(() => expect(search).toHaveFocus())
  expect(search).toHaveValue('')

  await user.keyboard('groc{Enter}')
  expect(
    await screen.findByRole('button', { name: 'Category for Green Market: Groceries' }),
  ).toBeVisible()
  await waitFor(() => expect(row('Green Market')).toHaveFocus())
  await user.keyboard('j')
  expect(row('Page Turner Books')).toHaveFocus()
})

it('treats shortcut letters as text while typing', async () => {
  const { api, user } = await openInbox()
  await user.keyboard('c')
  const search = await screen.findByRole('combobox', { name: 'Search categories' })
  await waitFor(() => expect(search).toHaveFocus())
  await user.keyboard('xujk')
  expect(search).toHaveValue('xujk')
  await user.keyboard('{Escape}')
  await waitFor(() => expect(row('Blue Door Coffee')).toHaveFocus())

  await user.keyboard('o')
  const notes = within(await screen.findByRole('dialog')).getByLabelText('Notes')
  await user.type(notes, 'xu{Enter}jk')
  expect(notes).toHaveValue('xu\njk')
  await user.clear(notes)
  await user.keyboard('{Escape}')
  expect(names()).toHaveLength(3)
  expect(api.callsTo('PATCH /transactions/1')).toEqual([])
  expect(api.callsTo('POST /transactions/review')).toEqual([])
})

it('returns to the row after the details close', async () => {
  const { user } = await openInbox()
  await user.keyboard('jo')
  expect(await screen.findByRole('dialog', { name: 'Green Market' })).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await waitFor(() => expect(row('Green Market')).toHaveFocus())
})

it('moves to the next row when a transaction is reviewed in its details', async () => {
  const { user } = await openInbox()
  await user.keyboard('o')
  await user.click(await screen.findByRole('switch', { name: 'Reviewed' }))
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Reviewed' })).toBeChecked())
  await user.keyboard('{Escape}')
  expect(names()).toEqual(['Green Market', 'Page Turner Books'])
  await waitFor(() => expect(row('Green Market')).toHaveFocus())
})

it('opens the details instead of the picker for loan and split rows', async () => {
  const loan = makeTransaction({
    id: 2,
    merchant: 'Green Market',
    category: null,
    category_source: 'none',
    on_loan: true,
  })
  const split = makeTransaction({
    id: 3,
    merchant: 'Page Turner Books',
    amount: '-18.00',
    splits: [
      { id: 1, category: refTo(groceries), amount: '-10.00', note: '' },
      { id: 2, category: refTo(dining), amount: '-8.00', note: 'Lunch' },
    ],
  })
  const { user } = await openInbox([loan, split])
  expect(row('Green Market')).toHaveTextContent('Transfer')
  expect(row('Page Turner Books')).toHaveTextContent('Split 2 ways')
  expect(screen.queryByRole('button', { name: /^Category for/ })).not.toBeInTheDocument()

  await user.keyboard('c')
  expect(await screen.findByRole('dialog', { name: 'Green Market' })).toHaveTextContent(
    'Activity on a loan account always counts as a transfer',
  )
  await user.keyboard('{Escape}')

  row('Page Turner Books').focus()
  await user.keyboard('c')
  const details = await screen.findByRole('dialog', { name: 'Page Turner Books' })
  expect(within(details).getByText('Dining out').closest('li')).toHaveTextContent('(Lunch)$8.00')
  expect(within(details).getByRole('button', { name: 'Edit split' })).toBeVisible()
})

it('keeps the details of the last transaction open after it is reviewed', async () => {
  const { user } = await openInbox([coffee])
  await user.keyboard('o')
  await user.click(await screen.findByRole('switch', { name: 'Reviewed' }))
  expect(await screen.findByText("You're all caught up")).toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Blue Door Coffee' })).toBeVisible()
})

it('is ready for shortcuts when opened from the menu', async () => {
  const { user } = renderRoute('/budgets', transactionRoutes([coffee, market]))
  const menu = within((await screen.findAllByRole('navigation', { name: 'Main' }))[0]!)
  await user.click(menu.getByRole('link', { name: /Review/ }))
  await screen.findByRole('list', { name: 'Transactions to review' })
  await waitFor(() => expect(row('Blue Door Coffee')).toHaveFocus())
})

it('waits for a review to be saved before undoing it', async () => {
  let finish = () => {}
  const { api, user } = await openInbox(undefined, {
    'POST /transactions/review': () =>
      new Promise((resolve) => {
        finish = () => resolve({ reviewed: 1, remaining: 2 })
      }),
  })
  await user.keyboard('{Enter}')
  await waitFor(() => expect(api.callsTo('POST /transactions/review')).toHaveLength(1))
  await user.keyboard('u')
  expect(names()).toHaveLength(3)
  expect(undos(api)).toEqual([])
  finish()
  await waitFor(() => expect(undos(api)).toHaveLength(1))
})

it('undoes the last review by keyboard once the inbox is empty', async () => {
  const { user } = await openInbox([coffee])
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('button', { name: 'Undo last review' })).toHaveFocus()
  await user.keyboard('u')
  await waitFor(() => expect(names()).toEqual(['Blue Door Coffee']))
})

it('says nothing about a review that was undone before it was saved', async () => {
  let answer = () => {}
  const waiting = new Promise<void>((resolve) => (answer = resolve))
  const { api, user } = await openInbox(undefined, {
    'POST /transactions/review': async () => {
      await waiting
      return { reviewed: 1, remaining: 2 }
    },
  })
  await user.keyboard('{Enter}u')
  answer()
  await waitFor(() => expect(undos(api)).toHaveLength(1))
  expect(screen.queryByText('Marked as reviewed.')).not.toBeInTheDocument()
})

it('shows a transaction again when a sync returns it to the inbox', async () => {
  const { client, user } = await openInbox()
  await user.keyboard('{Enter}')
  await screen.findByText('Marked as reviewed.')
  await waitFor(() => expect(client.isFetching()).toBe(0))
  client.setQueriesData({ queryKey: ['transactions'] }, (data: unknown) =>
    data
      ? { pages: [{ items: [coffee, market, books], next_cursor: null }], pageParams: [null] }
      : data,
  )
  await waitFor(() => expect(names()).toContain('Blue Door Coffee'))
})

it('keeps a reviewed row gone when the reload is interrupted by an edit', async () => {
  const { api, user } = await openInbox()
  const answer = transactionRoutes([coffee, market, books])['GET /transactions']
  let reloads = 0
  api.answer({ 'GET /transactions': () => (reloads++ === 0 ? new Promise(() => {}) : answer) })
  await user.keyboard('{Enter}')
  await waitFor(() => expect(reloads).toBe(1))
  api.answer({ 'GET /transactions': failWith(500) })
  await user.keyboard('x')
  await waitFor(() => expect(row('Green Market')).toHaveTextContent('excluded'))
  expect(names()).toEqual(['Green Market', 'Page Turner Books'])
})

it('undoes a review only once', async () => {
  const { api, user } = await openInbox()
  await user.keyboard('{Enter}')
  await screen.findByText('Marked as reviewed.')
  await user.keyboard('u')
  await waitFor(() => expect(names()).toHaveLength(3))
  expect(screen.queryByText('Marked as reviewed.')).not.toBeInTheDocument()
  await user.keyboard('u')
  expect(undos(api)).toHaveLength(1)
})

it('offers to use a new category every time, ahead of other rules', async () => {
  const { api, user } = await openInbox(undefined, {
    'POST /rules': { ...makeRule({ id: 9 }), changed: 3 },
    'DELETE /rules/9': () => new Response(null, { status: 204 }),
  })
  await user.keyboard('jc')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('groc{Enter}')
  await user.click(await screen.findByRole('button', { name: 'Always do this' }))
  await screen.findByText('Green Market will always be Groceries. 3 past transactions updated.')
  expect(api.callsTo('POST /rules')[0]?.body).toEqual({
    field: 'merchant',
    match: 'equals',
    value: 'Green Market',
    category_id: groceries.id,
    first: true,
  })
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.callsTo('DELETE /rules/9')).toHaveLength(1))
})

it('repeats the last category for its merchant with A', async () => {
  const { api, user } = await openInbox(undefined, { 'POST /rules': { ...makeRule(), changed: 0 } })
  await user.keyboard('a')
  expect(api.callsTo('POST /rules')).toEqual([])
  await user.keyboard('jc')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('groc{Enter}')
  await screen.findByText('Green Market is now Groceries.')
  await waitFor(() => expect(row('Green Market')).toHaveFocus())
  await user.keyboard('a')
  expect(await screen.findByText('Green Market will always be Groceries.')).toBeVisible()
  expect(api.callsTo('POST /rules')).toHaveLength(1)
})

it('starts a rule from the steady part of a bank description', async () => {
  const imported = makeTransaction({ id: 1, merchant: null, description: 'GRN MKT 0088 12/04' })
  const { api, user } = await openInbox([imported], {
    'GET /rules': [],
    'POST /rules': { ...makeRule(), changed: 0 },
    'POST /rules/preview': { matches: 3 },
  })
  await user.keyboard('c')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('groc{Enter}')
  await user.click(await screen.findByRole('button', { name: 'Always do this' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Add a rule' }))
  expect(dialog.getByLabelText('Text')).toHaveValue('GRN MKT')
  await user.click(dialog.getByRole('button', { name: 'Save rule' }))
  await waitFor(() => expect(api.callsTo('POST /rules')).toHaveLength(1))
  expect(api.callsTo('POST /rules')[0]?.body).toEqual({
    field: 'description',
    match: 'contains',
    value: 'GRN MKT',
    category_id: groceries.id,
    first: true,
  })
})

it('clears old months at once, after asking', async () => {
  const { api, user } = await openInbox(undefined, {
    'GET /transactions': { items: [coffee, market], next_cursor: 'more' },
    'POST /transactions/review': { reviewed: 212, remaining: 2 },
  })
  expect(screen.getByRole('button', { name: 'Mark these 2 reviewed' })).toBeVisible()
  const name = 'Mark everything before December reviewed'
  await user.click(screen.getByRole('button', { name }))
  expect(api.callsTo('POST /transactions/review')).toEqual([])
  await user.click(screen.getByRole('button', { name }))
  expect(await screen.findByText('Marked 212 earlier transactions as reviewed.')).toBeVisible()
  expect(api.callsTo('POST /transactions/review')[0]?.body).toEqual({ before: '2026-12-01' })
})

it('keeps the category when the menu is opened and Enter is pressed', async () => {
  const { api, user } = await openInbox()
  await user.keyboard('c')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument())
  expect(api.callsTo('PATCH /transactions/1')).toEqual([])
})

it('puts a changed rule back in its place, keeping later changes to other rules', async () => {
  const rule = (id: number, value: string) => makeRule({ id, position: id, match: 'equals', value })
  const green = rule(2, 'Green Market')
  const { api, user } = await openInbox(undefined, {
    'GET /rules': [rule(1, 'A'), green, rule(3, 'B'), rule(4, 'C')],
    'PATCH /rules/2': { ...green, position: 1, changed: 1 },
    'PUT /rules/order': [],
  })
  await user.keyboard('jc')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('groc{Enter}')
  await user.click(await screen.findByRole('button', { name: 'Always do this' }))
  await screen.findByText(/1 past transaction updated/)
  // Rule 3 was deleted in the meantime.
  api.answer({ 'GET /rules': [green, rule(1, 'A'), rule(4, 'C')] })
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.callsTo('PUT /rules/order')).toHaveLength(1))
  expect(api.callsTo('PUT /rules/order')[0]?.body).toEqual({ ids: [1, 2, 4] })
  expect(api.callsTo('PATCH /rules/2')[1]?.body).toMatchObject({ category_id: dining.id })
})

it('adds a category from the keyboard without touching the row behind', async () => {
  const vet = { ...groceries, id: 9, name: 'Vet' }
  const { api, user } = await openInbox(undefined, { 'POST /categories': vet })
  await user.keyboard('jc')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('Vet{Enter}')
  await screen.findByRole('dialog', { name: 'Add a category' })
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  api.answer({ 'GET /categories': [...categories, vet] })
  await user.keyboard('x{Tab}Pets{Enter}')
  await waitFor(() => expect(api.callsTo('POST /categories')).toHaveLength(1))
  expect(api.callsTo('POST /categories')[0]?.body).toMatchObject({ name: 'Vetx', group: 'Pets' })
  await waitFor(() => expect(row('Green Market')).toHaveFocus())
  expect(row('Green Market')).not.toHaveTextContent('excluded')
})

const moneyOut = makeTransaction({
  id: 1,
  merchant: 'To savings',
  amount: '-500.00',
  account_name: 'Checking',
  category: refTo(dining),
  category_source: 'manual',
})
const moneyIn = makeTransaction({
  id: 2,
  merchant: 'From checking',
  amount: '500.00',
  account_name: 'Savings',
  category: null,
  category_source: 'none',
})
const transferPair = { money_out: moneyOut, money_in: moneyIn, category: refTo(rent) }

it('marks both halves of a transfer at once, and puts both back', async () => {
  const { api, user } = await openInbox([moneyOut, moneyIn, { ...books, id: 9 }], {
    'GET /transactions/transfer-pairs': [transferPair],
  })
  api.answer({ 'GET /transactions/transfer-pairs': [] })
  await user.click(await screen.findByRole('button', { name: 'Mark $500.00 as a transfer' }))
  await screen.findByText('Marked as a transfer between your accounts.')
  expect(screen.queryByText('This looks like a transfer')).not.toBeInTheDocument()
  const edits = (id: number) => api.callsTo(`PATCH /transactions/${id}`).map(({ body }) => body)
  const marked = { category_id: rent.id, reviewed: true }
  expect([edits(1), edits(2)]).toEqual([[marked], [marked]])

  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(edits(2)).toHaveLength(2))
  expect(edits(1)[1]).toEqual({ category_id: dining.id, reviewed: false, auto_reviewed: false })
  expect(edits(2)[1]).toEqual({ category_id: null, reviewed: false, auto_reviewed: false })
})

it('leaves neither half marked when one half of a transfer fails', async () => {
  const { api, user } = await openInbox([moneyOut, moneyIn, { ...books, id: 9 }], {
    'GET /transactions/transfer-pairs': [transferPair],
    'PATCH /transactions/2': failWith(500),
  })
  await user.click(await screen.findByRole('button', { name: 'Mark $500.00 as a transfer' }))
  expect(await screen.findByText('The database is resting.')).toBeVisible()
  expect(api.callsTo('PATCH /transactions/1')[1]?.body).toEqual({
    category_id: dining.id,
    reviewed: false,
    auto_reviewed: false,
  })
})

it('takes back the last review that worked after another one fails', async () => {
  const { api, user } = await openInbox()
  await user.keyboard('{Enter}')
  await screen.findByText('Marked as reviewed.')
  const { 'POST /transactions/review': works } = transactionRoutes([coffee, market, books])
  api.answer({ 'POST /transactions/review': failWith(500) })
  await user.keyboard('{Enter}')
  await screen.findByText('The database is resting.')
  if (works) api.answer({ 'POST /transactions/review': works })
  await user.keyboard('u')
  await waitFor(() => expect(undos(api)).toEqual([[1]]))
})

it('excludes a row while its category is still being saved', async () => {
  const { api, user } = await openInbox()
  const saves = transactionRoutes([coffee])['PATCH /transactions/1']
  api.answer({
    'PATCH /transactions/1': (call) =>
      'category_id' in (call.body as object)
        ? new Promise(() => {})
        : typeof saves === 'function' && saves(call),
  })
  await user.keyboard('c')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('groc{Enter}')
  await waitFor(() => expect(row('Blue Door Coffee')).toHaveFocus())
  await user.keyboard('x')
  await waitFor(() => expect(api.callsTo('PATCH /transactions/1')).toHaveLength(2))
  expect(api.callsTo('PATCH /transactions/1')[1]?.body).toEqual({ excluded: true })
})

it('stops suggesting a pair that is not a transfer, until that is undone', async () => {
  const old = { ...moneyIn, reviewed: true, auto_reviewed: true }
  const { api, user } = await openInbox([moneyOut, old, { ...books, id: 9 }], {
    'GET /transactions/transfer-pairs': [{ ...transferPair, money_in: old }],
  })
  await user.click(await screen.findByRole('button', { name: '$500.00 is not a transfer' }))
  await screen.findByText('Not a transfer. Both are marked as reviewed.')
  expect(api.callsTo('PATCH /transactions/1')[0]?.body).toEqual({ reviewed: true })
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.callsTo('PATCH /transactions/2')).toHaveLength(2))
  expect(api.callsTo('PATCH /transactions/2')[1]?.body).toEqual({
    category_id: null,
    reviewed: true,
    auto_reviewed: true,
  })
})

it('marks every suggested transfer at once', async () => {
  const second = {
    ...transferPair,
    money_out: { ...moneyOut, id: 3 },
    money_in: { ...moneyIn, id: 4 },
  }
  const { api, user } = await openInbox(
    [moneyOut, moneyIn, second.money_out, second.money_in, { ...books, id: 9 }],
    {
      'GET /transactions/transfer-pairs': [transferPair, second],
    },
  )
  await user.click(await screen.findByRole('button', { name: 'Mark all 2' }))
  await screen.findByText('Marked 2 transfers between your accounts.')
  for (const id of [1, 2, 3, 4]) expect(api.callsTo(`PATCH /transactions/${id}`)).toHaveLength(1)
})

it('leaves suggested transfers alone when everything else is marked reviewed', async () => {
  const { api, user } = await openInbox(
    [moneyOut, moneyIn, { ...coffee, id: 3 }, { ...market, id: 4 }],
    { 'GET /transactions/transfer-pairs': [transferPair] },
  )
  expect(rows()).toHaveLength(2)
  await user.click(screen.getByRole('button', { name: 'Mark all 2 reviewed' }))
  await waitFor(() => expect(api.callsTo('POST /transactions/review')).toHaveLength(1))
  expect(api.callsTo('POST /transactions/review')[0]?.body).toMatchObject({ ids: [3, 4] })
  expect(await screen.findByText('Only the transfers above are left')).toBeVisible()
  expect(screen.queryByText("You're all caught up")).not.toBeInTheDocument()
})

it('keeps offering a rule after the same row is reviewed', async () => {
  const { user } = await openInbox()
  await user.keyboard('jc')
  await screen.findByRole('combobox', { name: 'Search categories' })
  await user.keyboard('groc{Enter}')
  await screen.findByRole('button', { name: 'Always do this' })
  await waitFor(() => expect(row('Green Market')).toHaveFocus())
  await user.keyboard('{Enter}')
  await waitFor(() => expect(names()).not.toContain('Green Market'))
  expect(screen.getByRole('button', { name: 'Always do this' })).toBeVisible()
})
