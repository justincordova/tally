import { addMonths } from '@/lib/dates'
import { ApiError, type Query } from '@/api/client'
import type {
  Account,
  Category,
  SpendingReport,
  SpendingRow,
  Transaction,
  TransactionPage,
  TransactionSummary,
} from '@/api/types'
import { fromCents, parseAmount, sumMoney, toCents } from '@/lib/money'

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
  if (path === '/transactions/summary') {
    const [rows, categories, accounts] = await Promise.all([
      load<Transaction[]>('transactions'),
      load<Category[]>('categories'),
      load<Account[]>('accounts'),
    ])
    return summarizeTransactions(rows, categories, accounts, query)
  }
  if (path === '/reports/spending') {
    const { today } = await load<{ today: string }>('auth-session')
    const report = await load<SpendingReport>('reports-spending')
    return sliceReport(report, String(query.from), String(query.to), today.slice(0, 7))
  }
  const single = /^\/transactions\/(\d+)$/.exec(path)
  if (single) {
    const rows = await load<Transaction[]>('transactions')
    const row = rows.find(({ id }) => id === Number(single[1]))
    if (!row) throw new ApiError(404, 'That transaction does not exist.')
    return row
  }
  const name = path.slice(1).replaceAll('/', '-')
  if (path === '/dashboard' || path === '/budgets') {
    const { today } = await load<{ today: string }>('auth-session')
    return load(`${name}-${String(query.month ?? today.slice(0, 7))}`)
  }
  return load(name)
}

const DEFAULT_LIMIT = 50

const partsOf = (row: Transaction) => (row.splits.length > 0 ? row.splits : [row])

/** Mirrors services/transactions.py for the filters the Activity and Review pages use. */
function matching(rows: Transaction[], query: Query): Transaction[] {
  const search = String(query.search ?? '').toLowerCase()
  const typed = parseAmount(search)
  const searchCents = typed === null ? null : Math.abs(toCents(typed))
  const min = query.amount_min ? toCents(String(query.amount_min)) : -Infinity
  const max = query.amount_max ? toCents(String(query.amount_max)) : Infinity
  return rows.filter((row) => {
    const parts = partsOf(row)
    const cents = toCents(row.amount)
    const size = query.either_direction ? Math.abs(cents) : cents
    const text = [row.merchant, row.description, row.notes].join('\n').toLowerCase()
    return (
      (text.includes(search) || Math.abs(cents) === searchCents) &&
      (!query.account_id || row.account_id === query.account_id) &&
      (!query.category_id || parts.some(({ category }) => category?.id === query.category_id)) &&
      (!query.recurring_series_id || row.recurring_series_id === query.recurring_series_id) &&
      (!query.uncategorized || (!row.on_loan && parts.some(({ category }) => !category))) &&
      (!query.date_from || row.effective_date >= String(query.date_from)) &&
      (!query.date_to || row.effective_date <= String(query.date_to)) &&
      (query.reviewed == null || row.reviewed === query.reviewed) &&
      (query.excluded == null || row.excluded === query.excluded) &&
      (query.pending == null || row.pending === query.pending) &&
      size >= min &&
      size <= max
    )
  })
}

export function filterTransactions(rows: Transaction[], query: Query): TransactionPage {
  const matches = matching(rows, query)
  const start = Number(query.cursor ?? 0)
  const end = start + Number(query.limit ?? DEFAULT_LIMIT)
  return {
    items: matches.slice(start, end),
    next_cursor: end < matches.length ? String(end) : null,
  }
}

/** Mirrors `summarize` in services/transactions.py. */
export function summarizeTransactions(
  rows: Transaction[],
  categories: Category[],
  accounts: Account[],
  query: Query,
): TransactionSummary {
  const kinds = new Map(categories.map(({ id, kind }) => [id, kind]))
  const cards = new Set(accounts.filter(({ type }) => type === 'credit').map(({ id }) => id))
  const matches = matching(rows, query)
  let spending = 0
  let income = 0
  for (const row of matches) {
    if (row.excluded || row.on_loan || row.currency !== 'USD') continue
    for (const { category, amount } of partsOf(row)) {
      if (query.category_id && category?.id !== query.category_id) continue
      if (query.uncategorized && category) continue
      const cents = toCents(amount)
      // Money into a card is almost always a payment from another account.
      if (!category && cents > 0 && cards.has(row.account_id)) continue
      const kind = category ? kinds.get(category.id) : cents < 0 ? 'expense' : 'income'
      if (kind === 'expense') spending -= cents
      if (kind === 'income') income += cents
    }
  }
  return { count: matches.length, spending: fromCents(spending), income: fromCents(income) }
}

/** The export covers every month. Mirrors services/reports.py for the part that is asked for. */
export function sliceReport(
  report: SpendingReport,
  from: string,
  to: string,
  currentMonth: string,
): SpendingReport {
  const months: string[] = []
  for (let month = from; month <= to && month <= currentMonth; month = addMonths(month, 1)) {
    months.push(month)
  }
  const kept = months.map((month) => report.months.indexOf(month))
  const finished = kept.filter((index) => index >= 0 && report.months[index] !== currentMonth)
  const slice = (row: SpendingRow): SpendingRow => {
    const pick = (indexes: number[]) => indexes.map((index) => row.amounts[index] ?? '0.00')
    const sum = toCents(sumMoney(pick(finished)))
    return {
      category: row.category,
      amounts: pick(kept),
      total: sumMoney(pick(kept)),
      average: finished.length > 0 ? fromCents(Math.round(sum / finished.length)) : null,
    }
  }
  return {
    months,
    rows: report.rows
      .map(slice)
      .filter(({ amounts }) => amounts.some((amount) => toCents(amount) !== 0))
      .sort((a, b) => toCents(b.total) - toCents(a.total)),
    spending: slice(report.spending),
    income: slice(report.income),
  }
}
