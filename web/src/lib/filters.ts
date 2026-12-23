import type { TransactionFilters } from '@/api/queries'
import { isDay } from '@/lib/dates'
import { parseAmount } from '@/lib/money'

export const STATUSES = ['unreviewed', 'pending', 'excluded'] as const

/** The Activity page's filters, as they appear in the URL. */
export interface ActivitySearch {
  q?: string
  account?: number
  category?: number | 'none'
  series?: number
  from?: string
  to?: string
  /** Size limits without a direction apply to money out. */
  direction?: 'in' | 'out'
  min?: string
  max?: string
  status?: (typeof STATUSES)[number]
}

const id = (value: unknown) =>
  Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : undefined

const amount = (value: unknown) =>
  value === undefined || value === '' ? undefined : (parseAmount(String(value)) ?? undefined)

/** Reads a URL that may have been typed or shortened by hand, dropping anything invalid. */
export function readActivitySearch(search: Record<string, unknown>): ActivitySearch {
  const status = STATUSES.find((option) => option === search.status)
  const result: ActivitySearch = {
    q: search.q === undefined || search.q === '' ? undefined : String(search.q),
    account: id(search.account),
    category: search.category === 'none' ? 'none' : id(search.category),
    series: id(search.series),
    from: isDay(search.from) ? search.from : undefined,
    to: isDay(search.to) ? search.to : undefined,
    direction:
      search.direction === 'in' || search.direction === 'out' ? search.direction : undefined,
    min: amount(search.min)?.replace('-', ''),
    max: amount(search.max)?.replace('-', ''),
    status,
  }
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined))
}

/** The API compares signed amounts, so a size limit needs a direction to become a range. */
export function toApiFilters(search: ActivitySearch): TransactionFilters {
  const { min, max } = search
  const hasSize = min !== undefined || max !== undefined
  const direction = search.direction ?? (hasSize ? 'out' : undefined)
  return {
    search: search.q,
    account_id: search.account,
    category_id: typeof search.category === 'number' ? search.category : undefined,
    recurring_series_id: search.series,
    uncategorized: search.category === 'none' || undefined,
    date_from: search.from,
    date_to: search.to,
    amount_min: direction === 'in' ? (min ?? '0.01') : max && `-${max}`,
    amount_max: direction === 'out' ? `-${min ?? '0.01'}` : max,
    reviewed: search.status === 'unreviewed' ? false : undefined,
    pending: search.status === 'pending' || undefined,
    excluded: search.status === 'excluded' || undefined,
  }
}
