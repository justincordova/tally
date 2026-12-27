import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { expect, it } from 'vitest'
import App from '@/App'
import { SESSION_CHANGED } from '@/api/session'
import { failWith, neverAnswers } from '@/test/api'
import { makeRun, session } from '@/test/fixtures'
import { renderWithApi } from '@/test/render'

const expired = failWith(401, 'Log in to continue.')
const signUpHeading = () => screen.findByRole('heading', { name: 'Create your account' })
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
  localStorage.removeItem(SESSION_CHANGED)
  await user.type(screen.getByLabelText('Email'), 'me@example.com')
  await user.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
  await openPage(user, 'Overview')
  expect(await screen.findByText('left to spend')).toBeVisible()
  expect(localStorage.getItem(SESSION_CHANGED)).not.toBeNull()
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

it('opens on creating an account when nobody has one, then goes to Accounts', async () => {
  const { api, user } = renderWithApi(<App />, {
    'GET /auth/session': expired,
    'GET /auth/options': { has_accounts: false, can_sign_up: true },
    'POST /auth/signup': failWith(409, 'That email already has an account.'),
  })
  expect(await signUpHeading()).toBeVisible()
  await user.type(screen.getByLabelText('Email'), 'me@example.com')
  await user.type(screen.getByLabelText('Password'), 'correct horse')
  await user.click(screen.getByRole('button', { name: 'Show password' }))
  expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text')
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('That email already has an account.')

  api.answer({ 'POST /auth/signup': session })
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  expect(await screen.findByRole('heading', { name: 'Accounts' })).toBeVisible()
  expect(api.callsTo('POST /auth/signup')[1]?.body).toEqual({
    email: 'me@example.com',
    password: 'correct horse',
  })
})

it('links the login and sign-up pages to each other', async () => {
  const { user } = renderWithApi(<App />, { 'GET /auth/session': expired })
  await loginHeading()
  await user.click(screen.getByRole('button', { name: 'Create an account' }))
  expect(await signUpHeading()).toBeVisible()
  expect(screen.getByLabelText('Email')).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'Log in' }))
  expect(await loginHeading()).toBeVisible()
})

it('offers no sign-up when new accounts are turned off', async () => {
  renderWithApi(<App />, {
    'GET /auth/session': expired,
    'GET /auth/options': { has_accounts: true, can_sign_up: false },
  })
  await loginHeading()
  expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument()
})

it('starts over when somebody else logs in after a session ends', async () => {
  const { api, user } = renderWithApi(<App />, {
    'POST /auth/login': { ...session, user_id: 2, name: 'Someone Else' },
  })
  await openPage(user, 'Accounts')
  await screen.findByRole('heading', { name: 'Accounts' })
  api.answer({ 'GET /budgets': expired })
  await openPage(user, 'Budgets')
  await loginHeading()

  // Slow answers must not leave the last person's figures on screen.
  api.answer({ 'GET /dashboard': neverAnswers, 'GET /accounts': neverAnswers })
  await user.type(screen.getByLabelText('Email'), 'other@example.com')
  await user.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
  expect(await screen.findByRole('heading', { name: 'Overview' })).toBeVisible()
  expect(screen.queryByText('left to spend')).not.toBeInTheDocument()
  expect(screen.getAllByText('Someone Else')[0]).toBeVisible()
})

it('follows a login in another tab', async () => {
  const { api, user } = renderWithApi(<App />)
  await openPage(user, 'Overview')
  await screen.findByText('left to spend')
  api.answer({
    'GET /auth/session': { ...session, user_id: 3, name: 'Third Person' },
    'GET /dashboard': neverAnswers,
  })
  window.dispatchEvent(new StorageEvent('storage', { key: SESSION_CHANGED }))
  expect((await screen.findAllByText('Third Person'))[0]).toBeVisible()
  expect(screen.queryByText('left to spend')).not.toBeInTheDocument()
})

it("keeps a sync's result from whoever logs in next", async () => {
  let finish = () => {}
  const { user } = renderWithApi(<App />, {
    'POST /sync': () => new Promise((resolve) => (finish = () => resolve([makeRun({ added: 7 })]))),
    'POST /auth/logout': () => new Response(null, { status: 204 }),
    'POST /auth/login': { ...session, user_id: 2 },
  })
  await openPage(user, 'Overview')
  await user.click(await screen.findByRole('button', { name: 'Sync now' }))
  await user.click(screen.getByRole('button', { name: / your account$/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Log out' }))
  await loginHeading()
  await user.type(screen.getByLabelText('Email'), 'you@example.com')
  await user.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
  await screen.findByRole('button', { name: 'Sync now' })
  finish()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.queryByText(/7 new transactions/)).not.toBeInTheDocument()
})
