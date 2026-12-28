import { useEffect, useEffectEvent, useId, useRef, useState, type ComponentProps } from 'react'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useRouter } from '@tanstack/react-router'
import { MagnifyingGlass, Plus, Receipt, SlidersHorizontal } from '@phosphor-icons/react'
import { buildUrl } from '@/api/client'
import {
  accountsQuery,
  categoriesQuery,
  recurringQuery,
  transactionQuery,
  transactionsQuery,
  transactionSummaryQuery,
  type TransactionFilters,
} from '@/api/queries'
import { useSession } from '@/api/session'
import type { Account, Category, Transaction } from '@/api/types'
import { AddTransaction } from '@/components/AddTransaction'
import { DateRangePicker } from '@/components/DateRangePicker'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { TransactionDialog } from '@/components/TransactionDialog'
import { TransactionRow } from '@/components/TransactionRow'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { takesOwnTransactions } from '@/lib/account-types'
import { IS_STATIC_DEMO } from '@/lib/demo'
import { formatLongDay } from '@/lib/dates'
import { readActivitySearch, toApiFilters, type ActivitySearch } from '@/lib/filters'
import { formatMoney, isNegative, isZero, parseAmount } from '@/lib/money'

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** The step before this one is the list the transaction was opened from. */
    openedFromList?: boolean
  }
}

const route = getRouteApi('/activity')

function groupByDay(transactions: Transaction[]): [string, Transaction[]][] {
  const days = new Map<string, Transaction[]>()
  for (const transaction of transactions) {
    const day = days.get(transaction.effective_date)
    if (day) day.push(transaction)
    else days.set(transaction.effective_date, [transaction])
  }
  return [...days]
}

export function ActivityPage() {
  const { open, add, ...search } = readActivitySearch(route.useSearch())
  const navigate = route.useNavigate()
  const filters = toApiFilters(search)
  const query = useInfiniteQuery({
    ...transactionsQuery(filters),
    placeholderData: keepPreviousData,
  })
  const filtered = Object.keys(search).length > 0
  const { today } = useSession()
  const { data: accounts = [] } = useQuery(accountsQuery)
  const ownAccounts = IS_STATIC_DEMO ? [] : accounts.filter(takesOwnTransactions)

  function change(edit: Record<string, unknown>) {
    void navigate({ search: readActivitySearch({ ...search, ...edit }), replace: true })
  }

  const listed = query.data?.pages
    .flatMap((page) => page.items)
    .find((transaction) => transaction.id === open)
  // A link can open a transaction that isn't on the list, or not loaded yet.
  const linked = useQuery({
    ...transactionQuery(open ?? 0),
    enabled: open !== undefined && !listed && !query.isPending,
  })
  const router = useRouter()

  function show(transaction: Transaction) {
    void navigate({
      search: { ...search, open: transaction.id },
      state: { openedFromList: true },
      resetScroll: false,
    })
  }

  // Going back closes the details, so closing them goes back too instead of adding a step.
  function close() {
    if (router.state.location.state.openedFromList) router.history.back()
    else void navigate({ search, replace: true, resetScroll: false })
  }

  return (
    <>
      <PageHeader title="Activity">
        {ownAccounts.length > 0 && (
          <Button
            variant="outline"
            onClick={() => void navigate({ search: { ...search, add: true }, replace: true })}
          >
            <Plus />
            Add
          </Button>
        )}
      </PageHeader>
      <Filters search={search} onChange={change} />
      <QueryState query={query}>
        {({ pages }) => {
          const days = groupByDay(pages.flatMap((page) => page.items))
          if (days.length === 0) {
            return filtered ? (
              <Empty icon={MagnifyingGlass} title="Nothing matches these filters">
                <Button variant="outline" onClick={() => void navigate({ search: {} })}>
                  Clear filters
                </Button>
              </Empty>
            ) : (
              <Empty icon={Receipt} title="No transactions yet">
                <p>Connect a bank or import a CSV file to get started.</p>
                <Link to="/accounts" className="text-link">
                  Go to Accounts
                </Link>
              </Empty>
            )
          }
          return (
            <div className="space-y-5">
              {filtered && <Totals filters={filters} />}
              {days.map(([day, transactions]) => (
                <section key={day}>
                  <h2 className="mb-2 text-sm font-semibold">
                    {formatLongDay(day)}
                    {day.slice(0, 4) !== today.slice(0, 4) && (
                      <span className="font-normal text-muted">, {day.slice(0, 4)}</span>
                    )}
                  </h2>
                  <ul className="rows">
                    {transactions.map((transaction) => (
                      <li key={transaction.id}>
                        <TransactionRow
                          transaction={transaction}
                          onOpen={() => show(transaction)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {query.hasNextPage && (
                <Button
                  variant="outline"
                  pending={query.isFetchingNextPage || query.isPlaceholderData}
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetchingNextPage ? 'Loading' : 'Show more'}
                </Button>
              )}
            </div>
          )
        }}
      </QueryState>
      {add && ownAccounts.length > 0 && (
        <AddTransaction
          accounts={ownAccounts}
          onClose={() => void navigate({ search, replace: true, resetScroll: false })}
        />
      )}
      {open !== undefined && (
        <TransactionDialog
          transaction={listed ?? linked.data ?? null}
          onClose={close}
          // The link's own address closes it.
          onLeave={() => {}}
          onChange={() => {}}
        />
      )}
      {open !== undefined && !listed && linked.error && (
        <Dialog open onClose={close} title="This transaction couldn't open">
          <p>{linked.error.message}</p>
        </Dialog>
      )}
    </>
  )
}

/** What the filtered transactions add up to, including the ones not loaded yet. */
function Totals({ filters }: { filters: TransactionFilters }) {
  const { data } = useQuery({
    ...transactionSummaryQuery(filters),
    placeholderData: keepPreviousData,
  })
  if (!data) return <p className="h-6" />
  const { count, spending, income } = data
  const amounts = [
    !isZero(spending) &&
      `${formatMoney(spending, { absolute: true })} ${isNegative(spending) ? 'came back' : 'spent'}`,
    !isZero(income) && `${formatMoney(income)} received`,
  ].filter(Boolean)
  return (
    <p className="figures text-muted">
      <span className="font-semibold text-ink">
        {amounts.length > 0 ? amounts.join(', ') : 'Nothing that counts toward totals'}
      </span>{' '}
      in {count.toLocaleString('en-US')} {count === 1 ? 'transaction' : 'transactions'}
    </p>
  )
}

interface FiltersProps {
  search: ActivitySearch
  onChange: (edit: Record<string, unknown>) => void
}

function Filters({ search, onChange }: FiltersProps) {
  const { data: accounts = [] } = useQuery(accountsQuery)
  const { data: categories = [] } = useQuery(categoriesQuery)
  const { q, ...others } = search
  const filters = toApiFilters(search)
  const { today } = useSession()
  const count = Object.keys(others).length
  // The dates have their own button, so they don't count as hidden filters.
  const hidden = Object.keys(others).filter((key) => key !== 'from' && key !== 'to')
  const extra = hidden.length
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="mb-6">
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 max-sm:basis-full">
          <MagnifyingGlass
            className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <DelayedInput
            type="search"
            aria-label="Search transactions"
            placeholder="Search name, note, or amount"
            className="pl-9"
            value={q ?? ''}
            onCommit={(value) => onChange({ q: value })}
          />
        </div>
        <DateRangePicker
          from={search.from}
          to={search.to}
          today={today}
          onChange={({ from, to }) => onChange({ from, to })}
          className="max-sm:flex-1"
        />
        <Button
          variant="outline"
          aria-expanded={expanded}
          aria-controls="filters"
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal />
          Filters
          {extra > 0 && (
            <span className="figures grid size-5 place-items-center rounded-full bg-accent text-xs text-on-accent">
              {extra}
            </span>
          )}
        </Button>
      </div>
      {!expanded && extra > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 text-sm">
          <ActiveFilters search={search} accounts={accounts} categories={categories} />
          <Button
            variant="ghost"
            size="sm"
            aria-label="Clear these filters"
            onClick={() => onChange(Object.fromEntries(hidden.map((key) => [key, undefined])))}
          >
            Clear
          </Button>
        </p>
      )}
      <div
        id="filters"
        hidden={!expanded}
        className="card mt-3 grid animate-rise grid-cols-2 gap-4 p-4 md:grid-cols-3 lg:grid-cols-6"
      >
        <Field label="Account">
          <Select
            value={String(search.account ?? '')}
            onChange={(account) => onChange({ account })}
            options={[
              { value: '', label: 'All accounts' },
              ...accounts
                .filter(({ hidden }) => !hidden)
                .map(({ id, name }) => ({ value: String(id), label: name })),
            ]}
          />
        </Field>
        <Field label="Category">
          <Select
            value={String(search.category ?? '')}
            onChange={(category) => onChange({ category })}
            options={[
              { value: '', label: 'All categories' },
              { value: 'none', label: 'Uncategorized' },
              ...categories.map(({ id, name }) => ({ value: String(id), label: name })),
            ]}
          />
        </Field>
        <Field label="Direction">
          <Select
            value={search.direction ?? ''}
            onChange={(direction) => onChange({ direction })}
            options={[
              { value: '', label: 'Both' },
              { value: 'out', label: 'Money out' },
              { value: 'in', label: 'Money in' },
            ]}
          />
        </Field>
        <Field label="Status">
          <Select
            value={search.status ?? ''}
            onChange={(status) => onChange({ status })}
            options={[
              { value: '', label: 'Any status' },
              { value: 'unreviewed', label: 'Not reviewed' },
              { value: 'pending', label: 'Pending' },
              { value: 'excluded', label: 'Excluded' },
            ]}
          />
        </Field>
        <Field label="At least">
          <DelayedInput
            inputMode="decimal"
            placeholder="$0"
            value={search.min ?? ''}
            isReady={isAmount}
            problem="Enter an amount like 1,200.50."
            onCommit={(min) => onChange({ min })}
          />
        </Field>
        <Field label="At most">
          <DelayedInput
            inputMode="decimal"
            placeholder="Any"
            value={search.max ?? ''}
            isReady={isAmount}
            problem="Enter an amount like 1,200.50."
            onCommit={(max) => onChange({ max })}
          />
        </Field>
        {search.series !== undefined && (
          <SeriesFilter value={search.series} onChange={(series) => onChange({ series })} />
        )}
        <div className="col-span-full flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-1 text-sm">
          {!IS_STATIC_DEMO && (
            <a
              href={buildUrl('/transactions/export', { ...filters })}
              download
              className="text-link"
            >
              Export {Object.keys(search).length > 0 ? 'these' : 'all'} as CSV
            </a>
          )}
          {count > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="-mr-3"
              onClick={() =>
                onChange(Object.fromEntries(Object.keys(others).map((key) => [key, undefined])))
              }
            >
              Clear filters
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

const STATUS = { unreviewed: 'Not reviewed', pending: 'Pending', excluded: 'Excluded' }

interface ActiveFiltersProps {
  search: ActivitySearch
  accounts: Account[]
  categories: Category[]
}

/** The filters in use while their panel is closed, such as "Groceries, Money out". */
function ActiveFilters({ search, accounts, categories }: ActiveFiltersProps) {
  const { account, category, direction, status, min, max, series } = search
  const { data: bills = [] } = useQuery({ ...recurringQuery, enabled: series !== undefined })
  const parts = [
    category === 'none' ? 'Uncategorized' : categories.find(({ id }) => id === category)?.name,
    accounts.find(({ id }) => id === account)?.name,
    series !== undefined && `Bill: ${bills.find(({ id }) => id === series)?.merchant ?? ''}`,
    direction && (direction === 'in' ? 'Money in' : 'Money out'),
    status && STATUS[status],
    min !== undefined && `At least ${formatMoney(min)}`,
    max !== undefined && `At most ${formatMoney(max)}`,
  ].filter(Boolean)
  return <span className="font-medium">{parts.join(', ')}</span>
}

function SeriesFilter({ value, onChange }: { value: number; onChange: (value: string) => void }) {
  const { data: series = [] } = useQuery(recurringQuery)
  return (
    <Field label="Recurring charge">
      <Select
        value={String(value)}
        onChange={onChange}
        options={[
          { value: '', label: 'All transactions' },
          ...series.map(({ id, merchant }) => ({ value: String(id), label: merchant })),
        ]}
      />
    </Field>
  )
}

interface DelayedInputProps extends Omit<ComponentProps<typeof Input>, 'onChange' | 'value'> {
  value: string
  onCommit: (value: string) => void
  /** Text that isn't ready stays in the box and changes nothing. */
  isReady?: (text: string) => boolean
  /** Shown under the box while its text isn't ready. */
  problem?: string
}

const isAmount = (text: string) => parseAmount(text) !== null

/** Waits for a pause in typing, so each letter doesn't start a new search. */
function DelayedInput({
  value,
  onCommit,
  isReady = () => true,
  problem,
  ...props
}: DelayedInputProps) {
  const problemId = useId()
  const [draft, setDraft] = useState(value)
  const [known, setKnown] = useState(value)
  const [focused, setFocused] = useState(false)
  const sent = useRef(value)
  if (value !== known) {
    setKnown(value)
    // The URL holds a tidied value ("12." becomes "12"), which must not interrupt typing.
    if (!focused) setDraft(value)
  }

  const text = draft.trim()
  const ready = text === '' || isReady(text)
  // Half an amount, such as "1,", isn't a mistake while it's being typed.
  const showsProblem = !ready && !focused && problem !== undefined

  const commit = useEffectEvent(() => {
    if (!ready) return
    if (text !== sent.current && text !== value) onCommit(text)
    sent.current = text
  })

  useEffect(() => {
    const timer = setTimeout(commit, 250)
    return () => clearTimeout(timer)
  }, [draft])

  return (
    <>
      <Input
        {...props}
        value={draft}
        aria-invalid={showsProblem || undefined}
        aria-describedby={showsProblem ? problemId : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          if (!ready) return
          if (text === sent.current) setDraft(value)
          else if (text !== value) {
            sent.current = text
            onCommit(text)
          }
        }}
      />
      {showsProblem && (
        <span id={problemId} className="block text-over">
          {problem}
        </span>
      )}
    </>
  )
}
