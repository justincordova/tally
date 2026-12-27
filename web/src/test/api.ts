import { vi } from 'vitest'
import type { SplitInput, Transaction, TransactionEdit, TransactionPage } from '@/api/types'
import {
  assistantSettings,
  categories,
  makeAccount,
  makeBank,
  makeBudgetMonth,
  makeDashboard,
  makeRule,
  makeRun,
  makeSeries,
  makeSpendingReport,
  makeTransaction,
  refTo,
  session,
} from '@/test/fixtures'

interface ReviewRequest {
  ids?: number[]
  reviewed?: boolean
  before?: string
}

export interface ApiCall {
  /** Method and path without the /api prefix, such as "GET /transactions". */
  route: string
  query: Record<string, string>
  /** Parsed JSON, or the FormData of an upload. */
  body: unknown
}

/** A JSON answer, or a function that works one out. Return a Response to control the status. */
type Reply = object | ((call: ApiCall) => unknown)
export type Routes = Record<string, Reply>

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

export const failWith =
  (status: number, detail = 'The database is resting.'): Reply =>
  () =>
    json({ detail }, status)

export const neverAnswers: Reply = () => new Promise(() => {})

const findCategory = (id: number | null | undefined) => {
  const found = categories.find((category) => category.id === id)
  return found ? refTo(found) : null
}

/** Remembers edits to these transactions, the way the real API does. */
export function transactionRoutes(rows: Transaction[]): Routes {
  const saved = new Map(rows.map((row) => [row.id, row]))
  const save = (id: number, edit: Partial<Transaction>) => {
    const changed = { ...makeTransaction(), ...saved.get(id), ...edit }
    saved.set(id, changed)
    return changed
  }
  const send = (ids: number[], reviewed: boolean) => {
    ids.forEach((id) => save(id, { reviewed }))
    return { reviewed: ids.length, remaining: waiting().length }
  }
  const waiting = () => [...saved.values()].filter(({ reviewed }) => !reviewed)

  const routes: Routes = {
    'GET /transactions': ({ query }): TransactionPage => ({
      items: query.reviewed === 'false' ? waiting() : [...saved.values()],
      next_cursor: null,
    }),
    'GET /transactions/summary': () => ({ count: saved.size, spending: '0.00', income: '0.00' }),
    'GET /transactions/review-count': () => ({ count: waiting().length }),
    'POST /transactions/review': ({ body }) => {
      const { ids, reviewed = true, before } = body as ReviewRequest
      const older = waiting().filter(({ effective_date }) => before && effective_date < before)
      return send(ids ?? older.map(({ id }) => id), reviewed)
    },
  }
  for (const { id } of rows) {
    routes[`PATCH /transactions/${id}`] = ({ body }) => {
      const { category_id, ...edit } = body as TransactionEdit
      return save(id, {
        ...(edit as Partial<Transaction>),
        ...(category_id !== undefined && {
          category: findCategory(category_id),
          category_source: category_id === null ? 'none' : 'manual',
        }),
      })
    }
    routes[`PUT /transactions/${id}/splits`] = ({ body }) =>
      save(id, {
        splits: (body as { splits: SplitInput[] }).splits.map((split, index) => ({
          id: index + 1,
          category: findCategory(split.category_id),
          amount: split.amount,
          note: split.note ?? '',
        })),
      })
  }
  return routes
}

const defaultRoutes = (): Routes => ({
  'GET /auth/session': session,
  'GET /auth/options': { has_accounts: true, can_sign_up: true },
  'GET /dashboard': makeDashboard(),
  'GET /budgets': makeBudgetMonth(),
  'GET /transactions/transfer-pairs': [],
  'GET /reports/spending': makeSpendingReport(),
  'GET /recurring': [makeSeries()],
  'GET /accounts': [makeAccount()],
  'GET /categories': categories,
  'GET /rules': [makeRule()],
  'GET /plaid/items': { items: [makeBank()], recorded_count: 1, limit: 10 },
  'GET /sync/runs': ({ query }) => (query.kind === 'backup' ? [] : [makeRun()]),
  'GET /assistant/settings': assistantSettings,
  ...transactionRoutes([makeTransaction()]),
})

/** Replaces fetch with an API that answers with realistic data, plus any routes given here. */
export function fakeApi(routes: Routes = {}) {
  const replies = { ...defaultRoutes(), ...routes }
  const calls: ApiCall[] = []

  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://localhost')
    const call: ApiCall = {
      route: `${init.method ?? 'GET'} ${url.pathname.replace(/^\/api/, '')}`,
      query: Object.fromEntries(url.searchParams),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    }
    calls.push(call)
    const reply = replies[call.route]
    if (reply === undefined) return json({ detail: `No fake answer for ${call.route}` }, 501)
    const answer: unknown = await (typeof reply === 'function' ? reply(call) : reply)
    if (!(answer instanceof Response)) return json(answer)
    if (!init.signal || !answer.body) return answer
    // Stopping a real request also ends an answer that is still arriving.
    return new Response(answer.body.pipeThrough(new TransformStream(), { signal: init.signal }), {
      status: answer.status,
    })
  })

  return {
    /** Changes answers partway through a test. */
    answer: (changed: Routes) => void Object.assign(replies, changed),
    callsTo: (route: string) => calls.filter((call) => call.route === route),
  }
}
