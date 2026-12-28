import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { dining, groceries, makeRule } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

it('deletes a category after choosing where its transactions go', async () => {
  const { api, user } = renderRoute('/categories', {
    [`DELETE /categories/${dining.id}`]: () => new Response(null, { status: 204 }),
  })
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${dining.name}`) }))
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  const dialog = within(await screen.findByRole('dialog', { name: `Delete ${dining.name}?` }))
  await user.click(dialog.getByRole('button', { name: /^Move everything to/ }))
  const options = await screen.findAllByRole('option')
  expect(options.map((option) => option.textContent)).not.toContain(dining.name)
  await user.click(screen.getByRole('option', { name: groceries.name }))
  await user.click(dialog.getByRole('button', { name: 'Delete category' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.callsTo(`DELETE /categories/${dining.id}`)).toHaveLength(1)
})

it('goes back from deleting without losing the category', async () => {
  const { user } = renderRoute('/categories')
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${dining.name}`) }))
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  await user.click(await screen.findByRole('button', { name: 'Back' }))
  expect(await screen.findByLabelText('Name')).toHaveValue(dining.name)
})

it('edits, reorders, and deletes rules', async () => {
  const first = makeRule()
  const second = makeRule({ id: 2, position: 2, value: 'Green Market' })
  const { api, user } = renderRoute('/categories', {
    'GET /rules': [first, second],
    'PATCH /rules/1': { ...first, changed: 2 },
    'PUT /rules/order': [second, first],
    'POST /rules/preview': { matches: 1 },
    'DELETE /rules/1': () => new Response(null, { status: 204 }),
  })
  await user.click(await screen.findByRole('button', { name: /^merchant contains "Blue Door"/ }))
  const text = await screen.findByLabelText('Text')
  expect(await screen.findByText('Matches 1 transaction so far.')).toBeVisible()
  await user.type(text, ' Coffee{Enter}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.callsTo('PATCH /rules/1')[0]?.body).toMatchObject({ value: 'Blue Door Coffee' })
  expect(screen.getByText('Rule saved. 2 past transactions updated.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.callsTo('PATCH /rules/1')).toHaveLength(2))
  expect(api.callsTo('PATCH /rules/1')[1]?.body).toMatchObject({ value: 'Blue Door' })
  // The edit didn't move the rule, so there is no order to put back.
  expect(api.callsTo('PUT /rules/order')).toEqual([])

  await user.click(screen.getByRole('button', { name: /^Move down: .*Blue Door/ }))
  await waitFor(() => expect(api.callsTo('PUT /rules/order')).toHaveLength(1))

  await user.click(screen.getByRole('button', { name: /^merchant contains "Blue Door"/ }))
  await user.click(await screen.findByRole('button', { name: 'Delete rule' }))
  expect(api.callsTo('DELETE /rules/1')).toEqual([])
  await user.click(await screen.findByRole('button', { name: 'Delete rule' }))
  await waitFor(() => expect(api.callsTo('DELETE /rules/1')).toHaveLength(1))
})
