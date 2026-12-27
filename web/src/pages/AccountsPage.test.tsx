import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { failWith } from '@/test/api'
import { makeAccount, makeBank, makeRun } from '@/test/fixtures'
import { pick, renderRoute } from '@/test/render'

const savings = makeAccount({
  id: 4,
  name: 'Old Savings',
  plaid_item_id: null,
  current_balance: '900.00',
})

it('adds an account in another currency and says it is left out of totals', async () => {
  const { api, user } = renderRoute('/accounts', {
    'POST /accounts': savings,
    'GET /accounts': [savings],
  })
  await user.click(await screen.findByRole('button', { name: 'Add a CSV account' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Add a CSV account' }))
  await user.type(dialog.getByLabelText('Name'), 'Euro Trip')
  await pick(user, dialog.getByLabelText(/^Currency/), 'EUR, Euro')
  expect(dialog.getByText(/Totals only count US dollars/)).toBeVisible()
  await user.type(dialog.getByLabelText(/^Current balance/), '250')
  await user.click(dialog.getByRole('button', { name: 'Add account' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.callsTo('POST /accounts')[0]?.body).toEqual({
    name: 'Euro Trip',
    type: 'depository',
    currency: 'EUR',
    current_balance: '250',
  })
  expect(await screen.findByText('Old Savings was added.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Import a file' }))
  expect(await screen.findByRole('heading', { name: 'Import a CSV file' })).toBeVisible()
})

it('closes an account you added yourself', async () => {
  const { api, user } = renderRoute('/accounts', {
    'GET /accounts': [savings],
    'PATCH /accounts/4': savings,
  })
  await user.click(await screen.findByRole('button', { name: 'Edit Old Savings' }))
  await user.click(await screen.findByRole('switch', { name: /^Account is closed/ }))
  await user.click(screen.getByRole('button', { name: 'Save account' }))
  await waitFor(() => expect(api.callsTo('PATCH /accounts/4')).toHaveLength(1))
  expect(api.callsTo('PATCH /accounts/4')[0]?.body).toMatchObject({ closed: true })
})

it("only offers a name and hiding for a bank's own account", async () => {
  const bank = makeAccount({ id: 5, name: 'Bank Checking', plaid_item_id: 7 })
  const { api, user } = renderRoute('/accounts', {
    'GET /accounts': [bank],
    'PATCH /accounts/5': bank,
  })
  await user.click(await screen.findByRole('button', { name: 'Edit Bank Checking' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.queryByLabelText('Type')).not.toBeInTheDocument()
  await user.click(dialog.getByRole('switch', { name: /^Hide from totals/ }))
  await user.click(dialog.getByRole('button', { name: 'Save account' }))
  await waitFor(() => expect(api.callsTo('PATCH /accounts/5')).toHaveLength(1))
  expect(api.callsTo('PATCH /accounts/5')[0]?.body).toEqual({
    id: undefined,
    name: 'Bank Checking',
    hidden: true,
  })
})

it('takes back an import from recent activity, after asking', async () => {
  const run = makeRun({ id: 9, kind: 'csv', plaid_item_id: null, can_undo: true })
  const { api, user } = renderRoute('/accounts', {
    'GET /sync/runs': ({ query }) => (query.kind === 'backup' ? [] : [run]),
    'DELETE /imports/9': { deleted: 3 },
  })
  await user.click(await screen.findByRole('button', { name: 'Undo import' }))
  expect(api.callsTo('DELETE /imports/9')).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Undo import' }))
  expect(await screen.findByText('Import undone. 3 transactions removed.')).toBeVisible()
})

it('removes a bank only after a choice about its history', async () => {
  const { api, user } = renderRoute('/accounts', { 'DELETE /plaid/items/7': failWith(500) })
  await user.click(await screen.findByRole('button', { name: 'Remove First Platypus Bank' }))
  const dialog = within(await screen.findByRole('dialog', { name: /^Remove First Platypus/ }))
  await user.click(dialog.getByRole('button', { name: 'Remove and keep its history' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('The database is resting.')
  expect(api.callsTo('DELETE /plaid/items/7')).toHaveLength(1)
})

it('still offers to undo an import after many syncs', async () => {
  const syncs = Array.from({ length: 12 }, (_, index) => makeRun({ id: 20 + index }))
  const old = makeRun({ id: 9, kind: 'csv', plaid_item_id: null, can_undo: true })
  const { user } = renderRoute('/accounts', { 'GET /sync/runs': [...syncs, old] })
  await user.click(await screen.findByText('Sync and import history'))
  expect(await screen.findByRole('button', { name: 'Undo import' })).toBeVisible()
})

it('shows what is wrong with a balance when Enter is pressed', async () => {
  const { user } = renderRoute('/accounts')
  await user.click(await screen.findByRole('button', { name: 'Add a CSV account' }))
  await user.type(await screen.findByLabelText(/^Current balance/), 'lots{Enter}')
  expect(screen.getByLabelText(/^Current balance/)).toBeInvalid()
})

it('removes a bank whose connection cannot be read from Tally only', async () => {
  const bank = makeBank({ readable: false })
  const { api, user } = renderRoute('/accounts', {
    'GET /plaid/items': { items: [bank], recorded_count: 1, limit: 10 },
    [`DELETE /plaid/items/${bank.id}`]: {},
  })
  expect(await screen.findByText(/Tally can't read this connection/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: `Remove ${bank.institution_name}` }))
  expect(await screen.findByRole('link', { name: 'my.plaid.com' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Remove and keep its history' }))
  await waitFor(() => expect(api.callsTo(`DELETE /plaid/items/${bank.id}`)).toHaveLength(1))
  const [call] = api.callsTo(`DELETE /plaid/items/${bank.id}`)
  expect(JSON.stringify(call)).toContain('only_here')
})
