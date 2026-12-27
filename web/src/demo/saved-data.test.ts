import { describe, expect, it, vi } from 'vitest'
import type { Query } from '@/api/client'
import {
  filterTransactions,
  readSavedData,
  sliceReport,
  summarizeTransactions,
} from '@/demo/saved-data'
import {
  categories,
  dining,
  groceries,
  makeAccount,
  makeSpendingReport,
  makeTransaction,
  refTo,
  rent,
  salary,
  session,
} from '@/test/fixtures'

const rows = [
  makeTransaction({
    id: 1,
    effective_date: '2026-12-20',
    amount: '1500.00',
    merchant: 'Acme Payroll',
    category: refTo(salary),
    reviewed: true,
  }),
  makeTransaction({
    id: 2,
    effective_date: '2026-12-15',
    amount: '-60.00',
    merchant: 'Green Market',
    description: 'GRN MKT 88',
    category: refTo(rent),
    splits: [
      { id: 1, category: refTo(groceries), amount: '-40.00', note: '' },
      { id: 2, category: null, amount: '-20.00', note: '' },
    ],
  }),
  makeTransaction({
    id: 3,
    effective_date: '2026-12-10',
    amount: '-20.00',
    merchant: null,
    description: 'CORNER CAFE',
    notes: 'Lunch with Sam',
    category: refTo(dining),
    account_id: 2,
    excluded: true,
  }),
  makeTransaction({
    id: 4,
    effective_date: '2026-12-05',
    amount: '-7.25',
    merchant: 'Mystery Shop',
    category: null,
    pending: true,
  }),
  makeTransaction({
    id: 5,
    effective_date: '2026-12-01',
    amount: '300.00',
    merchant: 'Loan payment',
    category: null,
    on_loan: true,
  }),
]

const find = (query: Query) => filterTransactions(rows, query).items.map(({ id }) => id)

describe('filterTransactions', () => {
  it.each<[string, Query, number[]]>([
    ['everything without filters', {}, [1, 2, 3, 4, 5]],
    ['a merchant in any case', { search: 'green' }, [2]],
    ['a bank description', { search: 'grn mkt' }, [2]],
    ['notes', { search: 'with sam' }, [3]],
    ['an amount in either direction', { search: '$60' }, [2]],
    ['nothing across two fields', { search: 'cafe lunch' }, []],
    ['both ends of a date range', { date_from: '2026-12-05', date_to: '2026-12-15' }, [2, 3, 4]],
    ['a category inside a split', { category_id: groceries.id }, [2]],
    ['no category that a split replaced', { category_id: rent.id }, []],
    ['uncategorized parts but not loans', { uncategorized: true }, [2, 4]],
    ['an account', { account_id: 2 }, [3]],
    ['only unreviewed rows', { reviewed: false }, [2, 3, 4, 5]],
    ['excluded rows', { excluded: true }, [3]],
    ['pending rows', { pending: true }, [4]],
    ['money out from $20 to $60', { amount_min: '-60', amount_max: '-20' }, [2, 3]],
    ['money in of at least $300', { amount_min: '300' }, [1, 5]],
    [
      '$20 to $60 either way',
      { amount_min: '20', amount_max: '60', either_direction: true },
      [2, 3],
    ],
    ['any money out', { amount_max: '-0.01' }, [2, 3, 4]],
    ['filters together', { search: 'm', amount_max: '-10', reviewed: false }, [2, 3]],
  ])('finds %s', (_name, query, ids) => {
    expect(find(query)).toEqual(ids)
  })

  it('pages through every match once', () => {
    const query = { date_from: '2026-12-05', limit: 2 }
    const first = filterTransactions(rows, query)
    expect(first.items.map(({ id }) => id)).toEqual([1, 2])
    const second = filterTransactions(rows, { ...query, cursor: first.next_cursor })
    expect(second.items.map(({ id }) => id)).toEqual([3, 4])
    expect(second.next_cursor).toBeNull()
  })
})

describe('summarizeTransactions', () => {
  it.each<[string, Query, object]>([
    ['every row that counts', {}, { count: 5, spending: '67.25', income: '1500.00' }],
    [
      'only the matching part of a split',
      { category_id: groceries.id },
      { count: 1, spending: '40.00', income: '0.00' },
    ],
    [
      'only the uncategorized parts',
      { uncategorized: true },
      { count: 2, spending: '27.25', income: '0.00' },
    ],
  ])('adds up %s', (_name, query, expected) => {
    expect(summarizeTransactions(rows, categories, [makeAccount()], query)).toEqual(expected)
  })
})

it('leaves an unexplained payment into a card out of income', () => {
  const payment = makeTransaction({ amount: '300.00', category: null })
  const card = makeAccount({ type: 'credit' })
  expect(summarizeTransactions([payment], categories, [card], {})).toMatchObject({ income: '0.00' })
})

it('cuts the spending report to the chosen months', () => {
  const report = sliceReport(makeSpendingReport(), '2026-10', '2026-11', '2026-12')
  expect(report.months).toEqual(['2026-10', '2026-11'])
  expect(report.rows[1]).toMatchObject({ total: '800.00', average: '400.00' })
  const current = sliceReport(makeSpendingReport(), '2026-12', '2026-12', '2026-12')
  // Nothing uncategorized was spent in December, and the month isn't over.
  expect(current.rows.map(({ average }) => average)).toEqual([null, null])
  const early = sliceReport(makeSpendingReport(), '2020-01', '2020-02', '2026-12')
  expect(early.months).toEqual(['2020-01', '2020-02'])
  expect(early.spending.amounts).toEqual(['0.00', '0.00'])
})

describe('readSavedData', () => {
  it('rejects every kind of change without a request', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      await expect(readSavedData(method, '/transactions/1')).rejects.toMatchObject({
        status: 403,
        message: expect.stringContaining('This demo is for browsing only.'),
      })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it("opens the demo's own month and explains a month it doesn't have", async () => {
    const files: Record<string, unknown> = {
      '/demo/auth-session.json': session,
      '/demo/budgets-2026-12.json': { month: '2026-12' },
    }
    vi.stubGlobal('fetch', async (url: string) =>
      files[url] ? Response.json(files[url]) : new Response('', { status: 404 }),
    )
    await expect(readSavedData('GET', '/budgets')).resolves.toEqual({ month: '2026-12' })
    await expect(readSavedData('GET', '/budgets', { month: '2020-01' })).rejects.toThrow(
      "This demo doesn't include that month.",
    )
  })

  it('finds one transaction, for a link that opens it', async () => {
    vi.stubGlobal('fetch', async () => Response.json(rows))
    await expect(readSavedData('GET', '/transactions/3')).resolves.toEqual(rows[2])
    await expect(readSavedData('GET', '/transactions/99')).rejects.toMatchObject({ status: 404 })
  })
})
