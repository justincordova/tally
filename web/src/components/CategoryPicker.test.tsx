import { useState } from 'react'
import { screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { CategoryPicker } from '@/components/CategoryPicker'
import { dining } from '@/test/fixtures'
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
  expect(options()).toEqual(['Groceries', 'Dining out'])
  const highlighted = () => screen.getByRole('combobox').getAttribute('aria-activedescendant')
  expect(highlighted()).toBe(screen.getByRole('option', { name: 'Groceries' }).id)
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
  expect(highlighted()).toBe(screen.getByRole('option', { name: 'Groceries' }).id)

  await user.keyboard('{Enter}')
  const button = await screen.findByRole('button', { name: 'Category: Groceries' })
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  await waitFor(() => expect(button).toHaveFocus())
})

it('says when nothing matches and keeps the choice', async () => {
  const user = await openPicker()
  await user.keyboard('zebra{Enter}')
  expect(screen.getByRole('status')).toHaveTextContent('No category matches "zebra".')
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: 'Category: Dining out' })).toBeVisible()
})

it('clears the category', async () => {
  const user = await openPicker()
  await user.click(screen.getByRole('option', { name: 'Uncategorized' }))
  expect(await screen.findByRole('button', { name: 'Category: Uncategorized' })).toBeVisible()
})
