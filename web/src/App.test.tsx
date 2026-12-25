import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { expect, it } from 'vitest'
import App from '@/App'
import { failWith } from '@/test/api'
import { session } from '@/test/fixtures'
import { renderWithApi } from '@/test/render'

const expired = failWith(401, 'Log in to continue.')
const loginHeading = () => screen.findByRole('heading', { name: 'Log in to Tally' })

// The app has one router for the whole browser tab, so each test picks its page.
async function openPage(user: UserEvent, name: string) {
  const [link] = await screen.findAllByRole('link', { name })
  if (link) await user.click(link)
}

it('asks for a login when there is no session, then opens the app', async () => {
  const { api, user } = renderWithApi(<App />, {
    'GET /auth/session': expired,
    'POST /auth/login': session,
  })
  expect(await loginHeading()).toBeVisible()
  await user.type(screen.getByLabelText('Email'), 'me@example.com')
  await user.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
  await openPage(user, 'Overview')
  expect(await screen.findByText('left to spend')).toBeVisible()
  expect(api.callsTo('POST /auth/login')[0]?.body).toEqual({
    email: 'me@example.com',
    password: 'correct horse',
  })
})

it('returns to login when the session expires while loading a page, and recovers', async () => {
  const { api, user } = renderWithApi(<App />, { 'POST /auth/login': session })
  await openPage(user, 'Overview')
  await screen.findByText('left to spend')
  api.answer({ 'GET /budgets': expired })
  await openPage(user, 'Budgets')
  expect(await loginHeading()).toBeVisible()
  expect(screen.getByText(/^Your session ended\./)).toBeVisible()
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()

  api.answer({ 'GET /budgets': budgets })
  await user.type(screen.getByLabelText('Email'), 'me@example.com')
  await user.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
  expect(await screen.findByText(/No budgets for December 2026/)).toBeVisible()
})

const budgets = {
  month: '2026-12',
  available: '0.00',
  net_spending: '0.00',
  left: '0.00',
  unbudgeted_spending: '0.00',
  categories: [],
}

it('returns to login when a change is refused because the session expired', async () => {
  const { user } = renderWithApi(<App />, { 'POST /sync': expired })
  await openPage(user, 'Overview')
  await user.click(await screen.findByRole('button', { name: 'Sync now' }))
  expect(await loginHeading()).toBeVisible()
})

it('offers a retry when Tally cannot be reached', async () => {
  const { api, user } = renderWithApi(<App />, { 'GET /auth/session': failWith(503, 'Starting.') })
  expect(await screen.findByRole('alert')).toHaveTextContent('Starting.')
  api.answer({ 'GET /auth/session': session })
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await openPage(user, 'Overview')
  expect(await screen.findByText('left to spend')).toBeVisible()
})

it('creates the account on a new Tally, then opens Accounts', async () => {
  const { api, user } = renderWithApi(<App />, {
    'GET /auth/session': expired,
    'GET /auth/setup': { needed: true },
    'POST /auth/setup': failWith(409, 'Tally already has an account.'),
  })
  expect(await screen.findByRole('heading', { name: 'Create your account' })).toBeVisible()
  await user.type(screen.getByLabelText('Email'), 'me@example.com')
  await user.type(screen.getByLabelText('Password'), 'correct horse')
  await user.click(screen.getByRole('button', { name: 'Show password' }))
  expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text')
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Tally already has an account.')

  api.answer({ 'POST /auth/setup': session })
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  expect(await screen.findByRole('heading', { name: 'Accounts' })).toBeVisible()
  expect(api.callsTo('POST /auth/setup')[1]?.body).toEqual({
    email: 'me@example.com',
    password: 'correct horse',
  })
})
