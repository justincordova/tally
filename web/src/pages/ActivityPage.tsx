import { useEffect, useEffectEvent, useId, useRef, useState, type ComponentProps } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { Search, SlidersHorizontal } from 'lucide-react'
import { accountsQuery, categoriesQuery, recurringQuery, transactionsQuery } from '@/api/queries'
import type { Transaction } from '@/api/types'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { TransactionDialog } from '@/components/TransactionDialog'
import { TransactionRow } from '@/components/TransactionRow'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { formatLongDay } from '@/lib/dates'
import { readActivitySearch, toApiFilters, type ActivitySearch } from '@/lib/filters'
import { parseAmount } from '@/lib/money'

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
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const query = useInfiniteQuery(transactionsQuery(toApiFilters(search)))
  const [open, setOpen] = useState<Transaction | null>(null)
  const filtered = Object.keys(search).length > 0

  function change(edit: Record<string, unknown>) {
    void navigate({ search: readActivitySearch({ ...search, ...edit }), replace: true })
  }

  return (
    <>
      <PageHeader title="Activity" />
      <Filters search={search} onChange={change} />
      <QueryState query={query}>
        {({ pages }) => {
          const days = groupByDay(pages.flatMap((page) => page.items))
          if (days.length === 0) {
            return filtered ? (
              <Empty title="Nothing matches these filters">
                <Button variant="outline" onClick={() => void navigate({ search: {} })}>
                  Clear filters
                </Button>
              </Empty>
            ) : (
              <Empty title="No transactions yet">
                <p>Connect a bank or import a CSV file from the Accounts page to get started.</p>
              </Empty>
            )
          }
          return (
            <div className="space-y-6">
              {days.map(([day, transactions]) => (
                <section key={day}>
                  <h2 className="mb-1 border-b border-line px-2 pb-1.5 text-sm font-semibold">
                    {formatLongDay(day)}
                    <span className="font-normal text-muted">, {day.slice(0, 4)}</span>
                  </h2>
                  <ul>
                    {transactions.map((transaction) => (
                      <li key={transaction.id}>
                        <TransactionRow
                          transaction={transaction}
                          onOpen={() => setOpen(transaction)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {query.hasNextPage && (
                <Button
                  variant="outline"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetchingNextPage ? 'Loading' : 'Show more'}
                </Button>
              )}
            </div>
          )
        }}
      </QueryState>
      <TransactionDialog transaction={open} onClose={() => setOpen(null)} onChange={setOpen} />
    </>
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
  const count = Object.keys(others).length
  const [expanded, setExpanded] = useState(count > 0)

  return (
    <div className="mb-6 space-y-4">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute top-3 left-3 size-4 text-muted" aria-hidden />
          <DelayedInput
            type="search"
            aria-label="Search transactions"
            placeholder="Search merchants, descriptions, and notes"
            className="pl-9"
            value={q ?? ''}
            onCommit={(value) => onChange({ q: value })}
          />
        </div>
        <Button
          variant="outline"
          aria-expanded={expanded}
          aria-controls="filters"
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal />
          Filters
          {count > 0 && <span className="text-accent">{count}</span>}
        </Button>
      </div>
      <div
        id="filters"
        hidden={!expanded}
        className="grid grid-cols-2 gap-3 border-b border-line pb-5 md:grid-cols-4"
      >
        <Field label="Account">
          <Select
            value={search.account ?? ''}
            onChange={(event) => onChange({ account: event.target.value })}
          >
            <option value="">All accounts</option>
            {accounts
              .filter(({ hidden }) => !hidden)
              .map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Category">
          <Select
            value={search.category ?? ''}
            onChange={(event) => onChange({ category: event.target.value })}
          >
            <option value="">All categories</option>
            <option value="none">Uncategorized</option>
            {categories.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From">
          <DelayedInput
            type="date"
            value={search.from ?? ''}
            isReady={isFullDate}
            onCommit={(from) => onChange({ from })}
          />
        </Field>
        <Field label="To">
          <DelayedInput
            type="date"
            value={search.to ?? ''}
            isReady={isFullDate}
            onCommit={(to) => onChange({ to })}
          />
        </Field>
        <Field label="Direction">
          <Select
            value={search.direction ?? ''}
            onChange={(event) => onChange({ direction: event.target.value })}
          >
            <option value="">{search.min || search.max ? 'Money out (default)' : 'Both'}</option>
            <option value="out">Money out</option>
            <option value="in">Money in</option>
          </Select>
        </Field>
        <Field label="Status">
          <Select
            value={search.status ?? ''}
            onChange={(event) => onChange({ status: event.target.value })}
          >
            <option value="">Any status</option>
            <option value="unreviewed">Not reviewed</option>
            <option value="pending">Pending</option>
            <option value="excluded">Excluded</option>
          </Select>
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
        {count > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="justify-self-start"
            onClick={() =>
              onChange(Object.fromEntries(Object.keys(others).map((key) => [key, undefined])))
            }
          >
            Clear filters
          </Button>
        )}
      </div>
    </div>
  )
}

function SeriesFilter({ value, onChange }: { value: number; onChange: (value: string) => void }) {
  const { data: series = [] } = useQuery(recurringQuery)
  return (
    <Field label="Recurring charge">
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">All transactions</option>
        {series.map(({ id, merchant }) => (
          <option key={id} value={id}>
            {merchant}
          </option>
        ))}
      </Select>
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

/** Typing a year passes through years such as 0002, which are valid but never wanted. */
const isFullDate = (text: string) => text >= '1900'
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
  const showsProblem = !ready && problem !== undefined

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
