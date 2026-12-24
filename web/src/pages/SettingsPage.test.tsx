import { screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { setTheme } from '@/lib/preferences'
import { failWith } from '@/test/api'
import { session } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

afterEach(() => {
  setTheme('system')
})

it('saves a new name', async () => {
  const { api, user } = renderRoute('/settings', {
    'PATCH /auth/profile': { ...session, name: 'Sam' },
  })
  const name = await screen.findByLabelText('Your name')
  expect(screen.getByRole('button', { name: 'Save name' })).toBeDisabled()
  await user.clear(name)
  await user.type(name, 'Sam')
  await user.click(screen.getByRole('button', { name: 'Save name' }))
  expect(await screen.findByText('Name saved.')).toBeVisible()
  expect(api.callsTo('PATCH /auth/profile')[0]?.body).toEqual({ name: 'Sam' })
})

it('asks for the password before changing the email', async () => {
  const { api, user } = renderRoute('/settings', {
    'PATCH /auth/profile': failWith(400, 'That password is wrong.'),
  })
  const email = await screen.findByLabelText('Login email')
  expect(screen.queryByLabelText('Your password, to confirm')).not.toBeInTheDocument()
  await user.clear(email)
  await user.type(email, 'new@example.com')
  await user.type(screen.getByLabelText('Your password, to confirm'), 'nope')
  await user.click(screen.getByRole('button', { name: 'Save email' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('That password is wrong.')
  expect(api.callsTo('PATCH /auth/profile')[0]?.body).toEqual({
    email: 'new@example.com',
    current_password: 'nope',
  })
})

it('changes the password and clears the form', async () => {
  const { api, user } = renderRoute('/settings', { 'PATCH /auth/profile': session })
  await user.type(await screen.findByLabelText('Current password'), 'old password')
  const next = screen.getByLabelText(/^New password/)
  await user.type(next, 'new password')
  await user.click(screen.getByRole('button', { name: 'Change password' }))
  await waitFor(() => expect(next).toHaveValue(''))
  expect(api.callsTo('PATCH /auth/profile')[0]?.body).toEqual({
    current_password: 'old password',
    new_password: 'new password',
  })
})

it('remembers the theme', async () => {
  const { user } = renderRoute('/settings?section=appearance')
  await user.click(await screen.findByRole('radio', { name: 'Dark' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('tally-theme')).toBe('dark')
})

it('shows the passwords being typed when asked', async () => {
  const { user } = renderRoute('/settings')
  const password = await screen.findByLabelText('Current password')
  expect(password).toHaveAttribute('type', 'password')
  await user.click(screen.getByRole('button', { name: 'Show passwords' }))
  expect(password).toHaveAttribute('type', 'text')
  await user.click(screen.getByRole('button', { name: 'Hide passwords' }))
  expect(password).toHaveAttribute('type', 'password')
})
