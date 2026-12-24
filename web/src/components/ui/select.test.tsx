import { expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Select } from '@/components/ui/select'
import { pick, renderWithApi } from '@/test/render'

const options = [
  { value: '', label: 'Any status' },
  { value: 'pending', label: 'Pending' },
  { value: 'excluded', label: 'Excluded' },
]

it('picks with the keyboard and can go back to the empty choice', async () => {
  const onChange = vi.fn()
  const { user } = renderWithApi(
    <Field label="Status">
      <Select options={options} defaultValue="" onChange={onChange} />
    </Field>,
  )
  const dropdown = screen.getByLabelText('Status')
  expect(dropdown).toHaveTextContent('Any status')
  dropdown.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('option', { name: 'Any status' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await user.keyboard('{ArrowDown}{Enter}')
  expect(onChange).toHaveBeenLastCalledWith('pending')
  await waitFor(() => expect(dropdown).toHaveFocus())
  expect(dropdown).toHaveTextContent('Pending')

  await pick(user, dropdown, 'Any status')
  expect(onChange).toHaveBeenLastCalledWith('')
})

it('closes on Escape without closing the dialog around it', async () => {
  const onClose = vi.fn()
  const { user } = renderWithApi(
    <Dialog open onClose={onClose} title="Edit">
      <Select aria-label="Status" options={options} defaultValue="" />
    </Dialog>,
  )
  await user.click(screen.getByLabelText('Status'))
  await screen.findByRole('option', { name: 'Pending' })
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
  expect(onClose).not.toHaveBeenCalled()
})
