import { ApiError, type Query } from '@/api/client'
import type { Transaction, TransactionPage } from '@/api/types'
import { toCents } from '@/lib/money'

/** Answers API requests from JSON that CI exported from the real API. See demo/export.py. */

const cache = new Map<string, Promise<unknown>>()

async function fetchFile(name: string): Promise<unknown> {
  const response = await fetch(`${import.meta.env.BASE_URL}demo/${name}.json`)
  if (response.ok) return response.json()
  if (response.status === 404) throw new ApiError(404, "This demo doesn't include that month.")
  throw new ApiError(response.status, "The demo data didn't load. Try again.")
}

function load<T>(name: string): Promise<T> {
  let file = cache.get(name)
  if (!file) {
    file = fetchFile(name)
    cache.set(name, file)
    // A failed file is requested again the next time.
    file.catch(() => cache.delete(name))
  }
  return file as Promise<T>
}

export async function readSavedData(
  method: string,
  path: string,
  query: Query = {},
): Promise<unknown> {
  if (method !== 'GET') {
    throw new ApiError(
      403,
      'This demo is for browsing only. Run Tally on your computer to make changes.',
    )
  }
  if (path === '/transactions') {
    return filterTransactions(await load<Transaction[]>('transactions'), query)
  }
  const name = path.slice(1).replaceAll('/', '-')
  if (path === '/dashboard' || path === '/budgets') {
    const { today } = await load<{ today: string }>('auth-session')
    return load(`${name}-${String(query.month ?? today.slice(0, 7))}`)
  }
  return load(name)
}

const DEFAULT_LIMIT = 50

/** Mirrors services/transactions.py for the filters the Activity and Review pages use. */
export function filterTransactions(rows: Transaction[], query: Query): TransactionPage {
  const search = String(query.search ?? '').toLowerCase()
  const min = query.amount_min ? toCents(String(query.amount_min)) : -Infinity
  const max = query.amount_max ? toCents(String(query.amount_max)) : Infinity
  const matches = rows.filter((row) => {
    const parts = row.splits.length > 0 ? row.splits : [row]
    const cents = toCents(row.amount)
    const text = [row.merchant, row.description, row.notes].join('\n').toLowerCase()
    return (
      text.includes(search) &&
      (!query.account_id || row.account_id === query.account_id) &&
      (!query.category_id || parts.some(({ category }) => category?.id === query.category_id)) &&
      (!query.recurring_series_id || row.recurring_series_id === query.recurring_series_id) &&
      (!query.uncategorized || (!row.on_loan && parts.some(({ category }) => !category))) &&
      (!query.date_from || row.effective_date >= String(query.date_from)) &&
      (!query.date_to || row.effective_date <= String(query.date_to)) &&
      (query.reviewed == null || row.reviewed === query.reviewed) &&
      (query.excluded == null || row.excluded === query.excluded) &&
      (query.pending == null || row.pending === query.pending) &&
      cents >= min &&
      cents <= max
    )
  })
  const start = Number(query.cursor ?? 0)
  const end = start + Number(query.limit ?? DEFAULT_LIMIT)
  return {
    items: matches.slice(start, end),
    next_cursor: end < matches.length ? String(end) : null,
  }
}
