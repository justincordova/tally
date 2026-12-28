import { screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { failWith } from '@/test/api'
import { renderRoute } from '@/test/render'

it('deletes the account only with the right password', async () => {
  const { api, user } = renderRoute('/settings', {
    'POST /auth/delete-account': failWith(400, 'That password is wrong.'),
  })
  await user.click(await screen.findByRole('button', { name: 'Delete my account' }))
  expect(await screen.findByRole('link', { name: 'Download your transactions' })).toHaveAttribute(
    'href',
    '/api/transactions/export',
  )
  await user.type(screen.getByLabelText('Your password, to confirm'), 'wrong')
  await user.click(screen.getByRole('button', { name: 'Delete everything' }))
  expect(await screen.findByText('That password is wrong.')).toBeInTheDocument()

  api.answer({ 'POST /auth/delete-account': {} })
  await user.click(screen.getByRole('button', { name: 'Delete everything' }))
  await waitFor(() => expect(api.callsTo('POST /auth/delete-account')).toHaveLength(2))
  expect(api.callsTo('POST /auth/delete-account')[0]?.body).toEqual({ current_password: 'wrong' })
})
