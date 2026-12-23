import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { failWith, transactionRoutes, type Routes } from '@/test/api'
import { makeTransaction } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

const EDIT = 'PATCH /transactions/1'

async function openDetails(routes: Routes = {}) {
  const page = renderRoute('/activity', {
    ...transactionRoutes([makeTransaction({ notes: 'Before' })]),
    ...routes,
  })
  await page.user.click(await screen.findByRole('button', { name: /Blue Door Coffee/ }))
  return { ...page, notes: await screen.findByLabelText('Notes') }
}

it('saves notes on leaving the box, and only when they changed', async () => {
  const { api, user, notes } = await openDetails()
  await user.click(notes)
  await user.tab()
  expect(api.callsTo(EDIT)).toEqual([])

  await user.clear(notes)
  await user.type(notes, '  With Sam ')
  await user.tab()
  await waitFor(() => expect(api.callsTo(EDIT)).toHaveLength(1))
  expect(api.callsTo(EDIT)[0]?.body).toEqual({ notes: 'With Sam' })
})

it('saves notes once when Escape closes the dialog, then returns to the row', async () => {
  const { api, user, notes } = await openDetails()
  await user.clear(notes)
  await user.type(notes, 'With Sam{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await waitFor(() => expect(api.callsTo(EDIT)).toHaveLength(1))
  expect(api.callsTo(EDIT)[0]?.body).toEqual({ notes: 'With Sam' })

  const row = screen.getByRole('button', { name: /Blue Door Coffee/ })
  await waitFor(() => expect(row).toHaveFocus())
  await user.keyboard('{Enter}')
  expect(await screen.findByLabelText('Notes')).toHaveValue('With Sam')
})

it('says when notes could not be saved and tries again next time', async () => {
  const { api, user, notes } = await openDetails({ [EDIT]: failWith(500) })
  await user.type(notes, ' and after')
  await user.tab()
  expect(await screen.findByText('The database is resting.')).toBeInTheDocument()
  expect(notes).toHaveValue('Before and after')

  await user.click(notes)
  await user.tab()
  await waitFor(() => expect(api.callsTo(EDIT)).toHaveLength(2))
})

it('shows a new split in the details and in the list', async () => {
  const { user } = await openDetails()
  await user.click(screen.getByRole('button', { name: 'Split between categories' }))
  const first = screen.getByLabelText('Amount for part 1')
  await user.clear(first)
  await user.type(first, '10')
  await user.type(screen.getByLabelText('Amount for part 2'), '2.50')
  await user.click(screen.getByRole('button', { name: 'Save split' }))

  expect(await screen.findByRole('heading', { name: 'Split' })).toBeVisible()
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Dining out$10.00',
    'Uncategorized$2.50',
  ])
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: /Blue Door Coffee/ })).toHaveTextContent('Split 2 ways')
})
