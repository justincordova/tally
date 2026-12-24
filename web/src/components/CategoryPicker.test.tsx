import { useState, type FormEvent } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CategoryPicker } from '@/components/CategoryPicker'
import { categories, dining } from '@/test/fixtures'
import { renderWithApi } from '@/test/render'

function Example() {
  const [value, setValue] = useState<number | null>(dining.id)
  return (
    <CategoryPicker label="Category" clearLabel="Uncategorized" value={value} onChange={setValue} />
  )
}

const options = () => screen.queryAllByRole('option').map((option) => option.textContent)

async function openPicker() {
  const { user } = renderWithApi(<Example />)
  await user.click(await screen.findByRole('button', { name: 'Category: Dining out' }))
  await waitFor(() => expect(screen.getByRole('combobox')).toHaveFocus())
  return user
}

it('finds a category by name or group and picks it with the keyboard', async () => {
  const user = await openPicker()
  expect(options()).toEqual(['Uncategorized', 'Groceries', 'Dining out', 'Rent', 'Salary'])
  expect(screen.getByRole('option', { name: 'Dining out' })).toHaveAttribute(
    'aria-selected',
    'true',
  )

  await user.keyboard('FOOD')
  expect(options()).toEqual(['Groceries', 'Dining out', 'Add "FOOD"'])
  const highlighted = () => screen.getByRole('combobox').getAttribute('aria-activedescendant')
  expect(highlighted()).toBe(screen.getByRole('option', { name: 'Groceries' }).id)
  await user.keyboard('{ArrowDown}{ArrowUp}')
  expect(highlighted()).toBe(screen.getByRole('option', { name: 'Groceries' }).id)

  await user.keyboard('{Enter}')
  const button = await screen.findByRole('button', { name: 'Category: Groceries' })
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  await waitFor(() => expect(button).toHaveFocus())
})

it('starts on the current choice, so Enter changes nothing', async () => {
  const user = await openPicker()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('button', { name: 'Category: Dining out' })).toBeVisible()
})

it('clears the category', async () => {
  const user = await openPicker()
  await user.click(screen.getByRole('option', { name: 'Uncategorized' }))
  expect(await screen.findByRole('button', { name: 'Category: Uncategorized' })).toBeVisible()
})

it('adds the category that was searched for and picks it', async () => {
  const vet = { ...dining, id: 9, name: 'Vet', group: 'Pets' }
  const onSubmit = vi.fn((event: FormEvent) => event.preventDefault())
  const { api, user } = renderWithApi(
    <form onSubmit={onSubmit}>
      <Example />
    </form>,
    { 'POST /categories': vet },
  )
  await user.click(await screen.findByRole('button', { name: 'Category: Dining out' }))
  await user.keyboard('Vet{Enter}')
  const dialog = within(await screen.findByRole('dialog', { name: 'Add a category' }))
  const name = dialog.getByLabelText('Name')
  expect(name).toHaveValue('Vet')
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  expect(name).toHaveFocus()
  await user.type(dialog.getByLabelText(/^Group/), 'Pets')
  api.answer({ 'GET /categories': [...categories, vet] })
  await user.click(dialog.getByRole('button', { name: 'Save category' }))
  const button = await screen.findByRole('button', { name: 'Category: Vet' })
  await waitFor(() => expect(button).toHaveFocus())
  expect(api.callsTo('POST /categories')[0]?.body).toMatchObject({ name: 'Vet', group: 'Pets' })
  // The form around the picker must not be sent along with the dialog's own.
  expect(onSubmit).not.toHaveBeenCalled()
})
