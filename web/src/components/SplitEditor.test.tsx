import { screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Transaction } from '@/api/types'
import { SplitEditor } from '@/components/SplitEditor'
import { failWith, transactionRoutes, type Routes } from '@/test/api'
import { dining, groceries, makeTransaction, refTo } from '@/test/fixtures'
import { renderWithApi } from '@/test/render'

const SAVE = 'PUT /transactions/1/splits'
const amount = (part: number) => screen.getByLabelText(`Amount for part ${part}`)
const saveButton = () => screen.getByRole('button', { name: 'Save split' })

function openEditor(transaction: Transaction, routes: Routes = {}) {
  const onSaved = vi.fn<(saved: Transaction) => void>()
  const page = renderWithApi(
    <SplitEditor transaction={transaction} onSaved={onSaved} onCancel={() => {}} />,
    { ...transactionRoutes([transaction]), ...routes },
  )
  return { ...page, onSaved }
}

it('saves only once the parts add up, with the sign of the purchase', async () => {
  const { api, user, onSaved } = openEditor(
    makeTransaction({ amount: '-100.10', category: refTo(groceries) }),
  )
  expect(screen.getByText('Divide $100.10 between categories.')).toBeVisible()
  expect(saveButton()).toBeDisabled()

  await user.clear(amount(1))
  await user.type(amount(1), '60.05')
  expect(screen.getByRole('status')).toHaveTextContent('$40.05 left to assign')
  expect(saveButton()).toBeDisabled()

  await user.type(amount(2), '50')
  expect(screen.getByRole('status')).toHaveTextContent('$9.95 too much')
  expect(saveButton()).toBeDisabled()

  await user.clear(amount(2))
  await user.type(amount(2), '40.05')
  expect(screen.getByRole('status')).toHaveTextContent('Adds up')
  await user.click(screen.getByRole('button', { name: /^Category for part 2/ }))
  await user.click(await screen.findByRole('option', { name: 'Dining out' }))
  await user.type(screen.getByLabelText('Note for part 2'), 'Lunch')
  await user.click(saveButton())

  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  expect(api.callsTo(SAVE)[0]?.body).toEqual({
    splits: [
      { category_id: groceries.id, amount: '-60.05', note: '' },
      { category_id: dining.id, amount: '-40.05', note: 'Lunch' },
    ],
  })
})

it('keeps a refund positive and fills a new part with what is left', async () => {
  const { api, user } = openEditor(makeTransaction({ amount: '0.60' }))
  await user.clear(amount(1))
  await user.type(amount(1), '0.10')
  await user.type(amount(2), '0.20')
  await user.click(screen.getByRole('button', { name: 'Add part' }))
  expect(amount(3)).toHaveValue('0.30')
  await user.click(saveButton())
  await waitFor(() => expect(api.callsTo(SAVE)).toHaveLength(1))
  expect(api.callsTo(SAVE)[0]?.body).toMatchObject({
    splits: [{ amount: '0.10' }, { amount: '0.20' }, { amount: '0.30' }],
  })
})

it('refuses parts that are zero, negative, or not a number', async () => {
  const { user } = openEditor(makeTransaction({ amount: '-10.00' }))
  for (const text of ['0', '-5', 'five']) {
    await user.clear(amount(2))
    await user.type(amount(2), text)
    expect(saveButton()).toBeDisabled()
  }
  // It only complains once you've finished typing.
  expect(amount(2)).toBeValid()
  await user.tab()
  expect(amount(2)).toBeInvalid()
})

const alreadySplit = makeTransaction({
  amount: '-18.00',
  splits: [
    { id: 1, category: refTo(groceries), amount: '-10.00', note: '' },
    { id: 2, category: null, amount: '-8.00', note: 'Lunch' },
  ],
})

it('starts from the saved split and can remove it', async () => {
  const { api, user, onSaved } = openEditor(alreadySplit)
  expect(amount(1)).toHaveValue('10.00')
  expect(amount(2)).toHaveValue('8.00')
  expect(screen.getByLabelText('Note for part 2')).toHaveValue('Lunch')

  await user.click(screen.getByRole('button', { name: 'Remove split' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  expect(api.callsTo(SAVE)[0]?.body).toEqual({ splits: [] })
  expect(onSaved.mock.calls[0]?.[0].splits).toEqual([])
})

it('keeps the typed amounts when saving fails', async () => {
  const { user, onSaved } = openEditor(alreadySplit, { [SAVE]: failWith(400, 'That changed.') })
  await user.click(saveButton())
  expect(await screen.findByRole('alert')).toHaveTextContent('That changed.')
  expect(amount(1)).toHaveValue('10.00')
  expect(onSaved).not.toHaveBeenCalled()
})
