import { screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import type { AssistantAccountEdit, AssistantProvider, AssistantSettings } from '@/api/types'
import { failWith, type ApiCall } from '@/test/api'
import { assistantSettings, makeBudgetMonth, makeBudget } from '@/test/fixtures'
import { pick, renderRoute } from '@/test/render'

const budget = {
  kind: 'budget',
  category_id: 1,
  category: 'Groceries',
  month: '2026-12',
  amount: '500.00',
  previous_amount: '400.00',
}
const rule = {
  kind: 'rule',
  field: 'merchant',
  match: 'contains',
  value: 'Blue Door',
  category_id: 2,
  category: 'Coffee',
  matches: 12,
}

const unconnected: AssistantSettings = {
  ...assistantSettings,
  ready: false,
  accounts: assistantSettings.accounts.map((row) => ({
    ...row,
    connected: false,
    has_key: false,
  })),
}

const stream = (...events: object[]) =>
  new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(''))
const say = (text: string, ...events: object[]) =>
  stream({ type: 'text', text }, ...events, { type: 'done' })

async function openPanel(routes: Parameters<typeof renderRoute>[1] = {}) {
  const view = renderRoute('/', routes)
  const [button] = await screen.findAllByRole('button', { name: 'Ask Tally' })
  await view.user.click(button!)
  const panel = await screen.findByRole('dialog', { name: 'Ask Tally' })
  return { ...view, panel: within(panel) }
}

const sent = (call: ApiCall | undefined) =>
  (call?.body as { messages: { role: string; text: string }[] }).messages

test('without a key it points to the settings', async () => {
  const { panel, user } = await openPanel({
    'GET /assistant/settings': unconnected,
  })
  await user.click(await panel.findByRole('link', { name: 'Set up the assistant' }))
  expect(await screen.findByLabelText('Your key')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('answers a question and remembers it for the next one', async () => {
  const { panel, user, api } = await openPanel({
    'POST /assistant/chat': () => say('You spent **$120.00** on dining.'),
  })
  const box = await panel.findByLabelText('Your question')
  await user.type(box, 'How much on dining?{Enter}')
  expect(await panel.findByText('$120.00')).toBeInTheDocument()
  expect(box).toHaveValue('')

  await user.type(box, 'And last month?{Enter}')
  await waitFor(() => expect(api.callsTo('POST /assistant/chat')).toHaveLength(2))
  expect(sent(api.callsTo('POST /assistant/chat')[1])).toEqual([
    { role: 'user', text: 'How much on dining?' },
    { role: 'assistant', text: 'You spent **$120.00** on dining.' },
    { role: 'user', text: 'And last month?' },
  ])
})

test('closing the panel keeps the conversation', async () => {
  const { panel, user } = await openPanel({ 'POST /assistant/chat': () => say('Fine so far.') })
  await user.click(await panel.findByRole('button', { name: 'How is this month going?' }))
  await panel.findByText('Fine so far.')
  expect(panel.getByLabelText('Your question')).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getAllByRole('button', { name: 'Ask Tally' })[0]!)
  expect(await screen.findByText('Fine so far.')).toBeInTheDocument()
})

const monthWith = (amount: string, set_this_month = false) =>
  makeBudgetMonth({
    categories: [makeBudget({ category_id: 1, budget: amount, set_this_month })],
  })

test('a suggested budget is saved only after Apply, and can be undone', async () => {
  let saved = '360.00'
  const budgets = () => monthWith(saved)
  const { panel, user, api } = await openPanel({
    'POST /assistant/chat': () => say('Try this.', { type: 'proposal', proposal: budget }),
    'GET /budgets': budgets,
    'PUT /budgets/1': ({ body }) => {
      saved = (body as { amount: string }).amount
      return {}
    },
    'DELETE /budgets/1': {},
  })
  await user.type(await panel.findByLabelText('Your question'), 'Raise groceries{Enter}')
  const card = within(
    await panel.findByRole('region', { name: 'Suggestion: Groceries budget: $500.00 a month' }),
  )
  expect(api.callsTo('PUT /budgets/1')).toHaveLength(0)

  await user.click(card.getByRole('button', { name: 'Apply' }))
  expect(await card.findByText('Applied')).toBeInTheDocument()
  expect(api.callsTo('PUT /budgets/1')[0]?.body).toEqual({ month: '2026-12', amount: '500.00' })

  await user.type(panel.getByLabelText('Your question'), 'Thanks{Enter}')
  await waitFor(() => expect(api.callsTo('POST /assistant/chat')).toHaveLength(2))
  expect(sent(api.callsTo('POST /assistant/chat')[1]).at(-1)?.text).toBe(
    '[Applied: Groceries budget of $500.00 from December 2026]\n\nThanks',
  )

  await user.click(card.getByRole('button', { name: 'Undo' }))
  expect(await card.findByRole('button', { name: 'Apply' })).toBeInTheDocument()
  // The month had no amount of its own, so undo removes the one it was given.
  expect(api.callsTo('DELETE /budgets/1')).toHaveLength(1)
  expect(api.callsTo('PUT /budgets/1')).toHaveLength(1)
})

test('undo leaves a newer budget alone', async () => {
  let saved = '360.00'
  const { panel, user, api } = await openPanel({
    'POST /assistant/chat': () => say('Try this.', { type: 'proposal', proposal: budget }),
    'GET /budgets': () => monthWith(saved, true),
    'PUT /budgets/1': {},
  })
  await user.type(await panel.findByLabelText('Your question'), 'Raise groceries{Enter}')
  await user.click(await panel.findByRole('button', { name: 'Apply' }))
  await panel.findByText('Applied')
  saved = '420.00'
  await user.click(panel.getByRole('button', { name: 'Undo' }))
  expect(await panel.findByRole('alert')).toHaveTextContent('This budget has changed since')
  expect(api.callsTo('PUT /budgets/1')).toHaveLength(1)
})

test('undo puts back the category the transaction had when it was applied', async () => {
  let category = { id: 5, name: 'Dining', icon: 'utensils', kind: 'expense' as const }
  const { panel, user, api } = await openPanel({
    'POST /assistant/chat': () =>
      stream(
        {
          type: 'proposal',
          proposal: {
            kind: 'category',
            transaction_id: 9,
            merchant: 'Cafe',
            date: '2026-12-01',
            amount: '-20.00',
            currency: 'EUR',
            category_id: 2,
            category: 'Coffee',
            previous_category: null,
          },
        },
        { type: 'done' },
      ),
    'GET /transactions/9': () => ({ category, category_source: 'manual' }),
    'PATCH /transactions/9': {},
  })
  await user.type(await panel.findByLabelText('Your question'), 'Sort it{Enter}')
  expect(await panel.findByText(/€20\.00 on Dec 1/)).toBeInTheDocument()
  await user.click(panel.getByRole('button', { name: 'Apply' }))
  await panel.findByText('Applied')
  category = { ...category, id: 2 }
  await user.click(panel.getByRole('button', { name: 'Undo' }))
  await panel.findByRole('button', { name: 'Apply' })
  expect(api.callsTo('PATCH /transactions/9').map(({ body }) => body)).toEqual([
    { category_id: 2 },
    { category_id: 5 },
  ])
})

test('undoing a suggested rule deletes the rule it made', async () => {
  const { panel, user, api } = await openPanel({
    'POST /assistant/chat': () => stream({ type: 'proposal', proposal: rule }, { type: 'done' }),
    'POST /rules': { id: 77 },
    // Someone already deleted it on the Categories page.
    'DELETE /rules/77': failWith(404, 'That rule no longer exists.'),
  })
  await user.type(await panel.findByLabelText('Your question'), 'Sort coffee{Enter}')
  await user.click(await panel.findByRole('button', { name: 'Apply' }))
  await user.click(await panel.findByRole('button', { name: 'Undo' }))
  expect(await panel.findByRole('button', { name: 'Apply' })).toBeInTheDocument()
  expect(api.callsTo('POST /rules')[0]?.body).toMatchObject({ first: true })
  expect(api.callsTo('DELETE /rules/77')).toHaveLength(1)
})

test('says why a suggestion could not be saved', async () => {
  const { panel, user } = await openPanel({
    'POST /assistant/chat': () => say('Try this.', { type: 'proposal', proposal: budget }),
    'GET /budgets': monthWith('400.00'),
    'PUT /budgets/1': failWith(409, 'A sync is running.'),
  })
  await user.type(await panel.findByLabelText('Your question'), 'Raise it{Enter}')
  await user.click(await panel.findByRole('button', { name: 'Apply' }))
  expect(await panel.findByRole('alert')).toHaveTextContent('A sync is running.')
  expect(panel.getByRole('button', { name: 'Apply' })).toBeInTheDocument()
})

test.each([
  [
    'an error from the assistant',
    () => stream({ type: 'error', message: 'Out of credit.' }),
    'Out of credit.',
  ],
  ['a cut-off answer', () => stream({ type: 'text', text: 'You' }), 'The answer was cut off'],
  ['a refused request', failWith(400, 'Add your key first.'), 'Add your key first.'],
])('explains %s', async (_name, reply, message) => {
  const { panel, user } = await openPanel({ 'POST /assistant/chat': reply })
  await user.type(await panel.findByLabelText('Your question'), 'Hello{Enter}')
  expect(await panel.findByRole('alert')).toHaveTextContent(message)
  expect(panel.getByLabelText('Your question')).toBeInTheDocument()
})

test('an answer can be stopped', async () => {
  const { panel, user } = await openPanel({
    'POST /assistant/chat': () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"type":"text","text":"Let me"}\n'))
          },
        }),
      ),
  })
  await user.type(await panel.findByLabelText('Your question'), 'Hello{Enter}')
  await panel.findByText('Let me')
  await user.click(panel.getByRole('button', { name: 'Stop' }))
  expect(await panel.findByRole('button', { name: 'Send' })).toBeInTheDocument()
  expect(panel.queryByRole('alert')).toBeNull()
})

/** Settings that remember what was saved, like the real API. */
function settingsApi(custom_servers: string[] = []) {
  let saved: AssistantSettings = { ...unconnected, custom_servers }
  const edit =
    (provider: AssistantProvider) =>
    ({ body }: ApiCall) => {
      const { api_key, ...fields } = body as AssistantAccountEdit
      const accounts = saved.accounts.map((row) => {
        if (row.provider !== provider) return row
        const has_key = api_key === undefined ? row.has_key : api_key !== null
        const next = { ...row, ...fields, model: fields.model ?? row.model, has_key }
        return { ...next, connected: has_key || Boolean(next.base_url) }
      })
      saved = { ...saved, accounts }
      return withReady()
    }
  const withReady = () => {
    const active = saved.accounts.find((row) => row.provider === saved.provider)
    return (saved = { ...saved, ready: Boolean(active?.connected && active.model) })
  }
  return {
    'GET /assistant/settings': () => saved,
    'PATCH /assistant/settings': ({ body }: ApiCall) => {
      saved = { ...saved, ...(body as Partial<AssistantSettings>) }
      return withReady()
    },
    'PATCH /assistant/accounts/anthropic': edit('anthropic'),
    'PATCH /assistant/accounts/openai': edit('openai'),
    'PATCH /assistant/accounts/custom': edit('custom'),
    'GET /assistant/accounts/openai/models': ['gpt-large', 'gpt-small'],
  }
}

test('the settings save a key and what the assistant can see', async () => {
  const { user, api } = renderRoute('/settings?section=assistant', settingsApi())
  await user.type(await screen.findByLabelText('Your key'), 'sk-ant-test')
  await user.click(screen.getByRole('button', { name: 'Save key' }))
  expect(await screen.findByText('A key is saved')).toBeInTheDocument()
  expect(screen.getByLabelText('Replace the key')).toHaveValue('')
  expect(api.callsTo('PATCH /assistant/accounts/anthropic')[0]?.body).toEqual({
    api_key: 'sk-ant-test',
  })

  await user.click(screen.getByRole('switch', { name: 'Accounts' }))
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Accounts' })).not.toBeChecked())
  expect(api.callsTo('PATCH /assistant/settings')[0]?.body).toEqual({ can_read_accounts: false })
})

test('another provider needs its own key and a model', async () => {
  const { user, api } = renderRoute('/settings?section=assistant', settingsApi())
  await pick(user, await screen.findByLabelText('Provider'), 'OpenAI (GPT)')
  expect(await screen.findByText('OpenAI API key')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Model/ })).toBeNull()

  await user.type(screen.getByLabelText('Your key'), 'sk-test')
  await user.click(screen.getByRole('button', { name: 'Save key' }))
  expect(await screen.findByText('Key saved. Now choose a model.')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Model: none chosen' }))
  await user.click(await screen.findByRole('option', { name: 'gpt-small' }))
  expect(await screen.findByRole('button', { name: 'Model: gpt-small' })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Model: gpt-small' }))
  await user.type(await screen.findByLabelText('Search models'), 'gpt-secret{Enter}')
  expect(await screen.findByRole('button', { name: 'Model: gpt-secret' })).toBeInTheDocument()
  expect(api.callsTo('PATCH /assistant/accounts/openai').map(({ body }) => body)).toEqual([
    { api_key: 'sk-test' },
    { model: 'gpt-small' },
    { model: 'gpt-secret' },
  ])
})

test('your own server is chosen from the allowed ones and needs no key', async () => {
  const routes = settingsApi(['http://localhost:11434/v1', 'http://localhost:1234/v1'])
  const { user, api } = renderRoute('/settings?section=assistant', routes)
  await pick(user, await screen.findByLabelText('Provider'), 'Your own server')
  await pick(user, await screen.findByLabelText(/^Address/), 'http://localhost:1234/v1')
  await user.click(screen.getByRole('button', { name: 'Save server' }))
  expect(await screen.findByText('Connected')).toBeInTheDocument()
  // The first click only asks.
  await user.click(screen.getByRole('button', { name: 'Disconnect' }))
  expect(screen.getByText('Connected')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Disconnect' }))
  await waitFor(() => expect(screen.queryByText('Connected')).toBeNull())
  expect(api.callsTo('PATCH /assistant/accounts/custom').map(({ body }) => body)).toEqual([
    { base_url: 'http://localhost:1234/v1' },
    { base_url: null },
  ])
})

test('explains how to allow a server when none is', async () => {
  const { user } = renderRoute('/settings?section=assistant', settingsApi())
  await pick(user, await screen.findByLabelText('Provider'), 'Your own server')
  expect(await screen.findByText(/First add its address to/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Save server' })).not.toBeInTheDocument()
})
