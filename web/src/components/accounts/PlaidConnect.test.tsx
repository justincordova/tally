import { screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { failWith, type Routes } from '@/test/api'
import { makeBank, session } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

interface LinkOptions {
  onSuccess: (token: string, metadata: object) => void
}

const link = vi.hoisted(() => ({ options: null as LinkOptions | null }))
vi.mock('react-plaid-link', () => ({
  usePlaidLink: (options: LinkOptions) => {
    link.options = options
    return { open: () => {}, ready: true, error: null }
  },
}))

const metadata = {
  institution: { institution_id: 'ins_1', name: 'Harbor Bank' },
  accounts: [{ name: 'Checking', mask: '1234' }],
}
const ADD = 'POST /plaid/items'

beforeEach(() => {
  link.options = null
})

function openAccounts(routes: Routes) {
  return renderRoute('/accounts', {
    'GET /auth/session': { ...session, plaid_configured: true },
    'POST /plaid/link-token': { link_token: 'link-1' },
    'POST /sync': [],
    ...routes,
  })
}

async function finishLogin() {
  await waitFor(() => expect(link.options).not.toBeNull())
  link.options?.onSuccess('public-1', metadata)
}

it('asks before connecting a bank that looks like one already here', async () => {
  const { api, user } = openAccounts({
    [ADD]: () =>
      new Response(JSON.stringify({ detail: 'You have this one.', code: 'likely_duplicate' }), {
        status: 409,
      }),
  })
  await user.click(await screen.findByRole('button', { name: 'Connect a bank' }))
  await finishLogin()
  expect(await screen.findByText('You have this one.')).toBeVisible()

  api.answer({ [ADD]: makeBank() })
  await user.click(screen.getByRole('button', { name: 'Connect anyway' }))
  await waitFor(() => expect(api.callsTo('POST /sync')).toHaveLength(1))
  expect(
    api.callsTo(ADD).map(({ body }) => (body as { confirm_duplicate: boolean }).confirm_duplicate),
  ).toEqual([false, true])
})

it('says why a bank could not be saved and lets the person try again', async () => {
  const { user } = openAccounts({ [ADD]: failWith(502, 'Plaid is not answering.') })
  await user.click(await screen.findByRole('button', { name: 'Connect a bank' }))
  await finishLogin()
  expect(await screen.findByText('Plaid is not answering.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Connect a bank' })).toBeEnabled()
})

it('repairs a bank that needs a new login', async () => {
  const bank = makeBank({ status: 'login_required' })
  const repaired = `POST /plaid/items/${bank.id}/repaired`
  const { api, user } = openAccounts({
    'GET /plaid/items': { items: [bank], recorded_count: 1, limit: 10 },
    [repaired]: bank,
  })
  await user.click(await screen.findByRole('button', { name: 'Log in again' }))
  await finishLogin()
  await waitFor(() => expect(api.callsTo(repaired)).toHaveLength(1))
  expect(api.callsTo(ADD)).toEqual([])
})
