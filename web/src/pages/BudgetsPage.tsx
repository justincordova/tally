import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { budgetsQuery, useClearBudget, useSetBudget } from '@/api/queries'
import { useSession } from '@/api/session'
import type { BudgetMonth, CategoryBudget } from '@/api/types'
import { Disclosure } from '@/components/Disclosure'
import { BudgetBar, BudgetStatus } from '@/components/BudgetBar'
import { EditBudget } from '@/components/budgets/EditBudget'
import { StartBudgets } from '@/components/budgets/StartBudgets'
import { CategoryIcon } from '@/components/CategoryIcon'
import { Figure } from '@/components/Figure'
import { Meter } from '@/components/Meter'
import { MonthNav } from '@/components/MonthNav'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { isUsual } from '@/lib/budgets'
import {
  addMonths,
  formatDay,
  formatMonth,
  formatMonthName,
  monthOf,
  monthRange,
} from '@/lib/dates'
import { readMonth } from '@/lib/filters'
import { formatMoney, fromCents, isNegative, isZero, sumMoney, toCents } from '@/lib/money'
import { showNotice } from '@/lib/notice'

const route = getRouteApi('/budgets')

export function BudgetsPage() {
  const latest = monthOf(useSession().today)
  const { month = latest } = readMonth(route.useSearch(), addMonths(latest, 1))
  const navigate = route.useNavigate()
  const query = useQuery({ ...budgetsQuery(month), placeholderData: keepPreviousData })
  return (
    <>
      <PageHeader title="Budgets">
        <MonthNav
          month={month}
          // Next month can be planned ahead.
          latest={addMonths(latest, 1)}
          onChange={(next) => void navigate({ search: next === latest ? {} : { month: next } })}
        />
      </PageHeader>
      <QueryState query={query}>
        {(data) => <Budgets key={data.month} data={data} isLatest={data.month === latest} />}
      </QueryState>
    </>
  )
}

/** Whether the budgets fit in a usual month's income. */
function IncomeCheck({ data }: { data: BudgetMonth }) {
  const { average_income: income, categories } = data
  if (!isUsual(income)) return null
  const total = sumMoney(categories.flatMap(({ budget }) => (budget === null ? [] : [budget])))
  const spare = fromCents(toCents(income) - toCents(total))
  return (
    <p className="figures mt-1 text-sm text-muted">
      Your budgets add up to {formatMoney(total)} a month,{' '}
      {isNegative(spare) ? (
        <span className="text-warning">
          {formatMoney(spare, { absolute: true })} more than you usually bring in
        </span>
      ) : (
        `${formatMoney(spare)} less than you usually bring in`
      )}
      .
    </p>
  )
}

function Budgets({ data, isLatest }: { data: BudgetMonth; isLatest: boolean }) {
  const { today } = useSession()
  const [editingId, setEditingId] = useState<number | null>(null)
  const [starting, setStarting] = useState(false)
  const change = useSetBudget()
  const clear = useClearBudget()
  const budgeted = data.categories.filter(({ budget }) => budget !== null)
  const others = data.categories.filter(({ budget }) => budget === null)
  const canStart = data.categories.some(({ recent_average }) => isUsual(recent_average))
  const isUsed = (row: CategoryBudget) =>
    !isZero(row.net_spending) ||
    isUsual(row.recent_average) ||
    data.bills.some(({ category_id }) => category_id === row.category_id)
  const weight = ({ recent_average, net_spending }: CategoryBudget) =>
    Math.max(toCents(recent_average ?? '0'), toCents(net_spending))
  const used = others.filter(isUsed).sort((a, b) => weight(b) - weight(a))
  const unused = others.filter((row) => !isUsed(row))
  const inOrder = [...used, ...unused]
  const next = inOrder[inOrder.findIndex(({ category_id }) => category_id === editingId) + 1]
  const editing = data.categories.find(({ category_id }) => category_id === editingId)
  const isPlanned = data.month > monthOf(today)
  const over = isNegative(data.left)
  const share = Number(data.net_spending) / (Number(data.available) || 1)

  async function stop(stopped: CategoryBudget) {
    const { category_id, name, budget, next_budget, set_this_month } = stopped
    const { month } = data
    setEditingId(null)
    try {
      await change.mutateAsync({ category_id, month, amount: null })
    } catch {
      return // The error is already on screen.
    }
    showNotice({
      message: `${name} has no budget from ${formatMonth(month)}.`,
      tone: 'info',
      action: {
        label: 'Undo',
        run: () => {
          if (!set_this_month) return clear.mutate({ category_id, month })
          if (next_budget === budget) return change.mutate({ category_id, month, amount: budget })
          // The amount was for this month only, so the lasting one goes back first.
          change
            .mutateAsync({ category_id, month, amount: next_budget })
            .then(() =>
              change.mutateAsync({ category_id, month, amount: budget, only_this_month: true }),
            )
            .catch(() => {}) // The error is already on screen.
        },
      },
    })
  }

  const row = (category: CategoryBudget) => ({
    row: category,
    data,
    isPlanned,
    onEdit: () => setEditingId(category.category_id),
  })

  return (
    <div className="space-y-8">
      {budgeted.length > 0 ? (
        <>
          <Section>
            <Figure
              amount={data.left}
              absolute
              over={over}
              label={over ? 'over your budgets' : 'left in your budgets'}
            />
            <Meter
              className="mt-3 max-w-md"
              share={over ? 1 : share}
              status={over ? 'over' : share >= 0.9 ? 'close' : 'on_track'}
            />
            <p className="figures mt-3 text-sm text-muted">
              {formatMoney(data.net_spending)} spent of {formatMoney(data.available)}
            </p>
            {data.month >= monthOf(today) && <IncomeCheck data={data} />}
          </Section>
          <ul className="rows">
            {budgeted.map((category) => (
              <li key={category.category_id}>
                <BudgetRow {...row(category)} />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="space-y-4">
          <p className="max-w-prose text-muted">
            No budgets for {formatMonth(data.month)}.{' '}
            {canStart
              ? 'Start with what you usually spend, or set them one at a time below.'
              : 'Pick a category below and choose how much you want to spend on it each month.'}
          </p>
          {canStart && <Button onClick={() => setStarting(true)}>Start from usual spending</Button>}
        </div>
      )}

      {others.length > 0 && (
        <Section title="Without a budget">
          <p className="mb-3 text-sm text-muted">
            {formatMoney(data.unbudgeted_spending)} spent, including anything uncategorized.
          </p>
          {used.length > 0 && (
            <ul className="rows">
              {used.map((category) => (
                <li key={category.category_id}>
                  <OtherRow {...row(category)} />
                </li>
              ))}
            </ul>
          )}
          {unused.length > 0 && (
            <Disclosure
              title={
                <>
                  {unused.length} {unused.length === 1 ? 'category' : 'categories'} with nothing
                  spent
                </>
              }
              className="mt-2"
              open={used.length === 0}
            >
              <ul className="gap-x-10 md:columns-2">
                {unused.map((category) => (
                  <li key={category.category_id} className="break-inside-avoid">
                    <OtherRow {...row(category)} />
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </Section>
      )}

      {editing && (
        <EditBudget
          row={editing}
          month={data.month}
          isLatest={isLatest}
          onClose={() => setEditingId(null)}
          onNext={
            editing.budget === null && next ? () => setEditingId(next.category_id) : undefined
          }
          onStop={() => void stop(editing)}
        />
      )}
      {starting && <StartBudgets data={data} onClose={() => setStarting(false)} />}
    </div>
  )
}

interface BudgetRowProps {
  row: CategoryBudget
  data: BudgetMonth
  /** The month hasn't started, so the one before it can still change what it leaves. */
  isPlanned: boolean
  onEdit: () => void
}

/** The transactions behind a row. A planned month has none, so it shows the ones that shaped it. */
const rowSearch = ({ row, data: { month }, isPlanned }: BudgetRowProps) => ({
  category: row.category_id,
  ...(isPlanned
    ? { from: `${addMonths(month, -3)}-01`, to: monthRange(addMonths(month, -1)).to }
    : monthRange(month)),
})

/** The bills a planned month already holds, such as "Insurer, $1,200.00, due Jan 5". */
function Bills({ row, data, isPlanned }: BudgetRowProps) {
  const bills = data.bills.filter(({ category_id }) => category_id === row.category_id)
  if (!isPlanned || bills.length === 0) return null
  return bills.map(({ series_id, date, merchant, amount }) => (
    <span key={`${series_id} ${date}`} className="figures block text-sm text-muted">
      {merchant}, {formatMoney(amount, { absolute: true })}, due {formatDay(date)}
    </span>
  ))
}

const rowLink =
  'grid min-w-0 flex-1 items-center gap-x-4 rounded-md px-3 text-left -outline-offset-2 transition-colors duration-100 hover:bg-raised active:bg-raised'

function BudgetRow(props: BudgetRowProps) {
  const { row, data, isPlanned, onEdit } = props
  const carry = row.carry !== null && !isZero(row.carry) ? row.carry : null
  return (
    <div className="flex items-center gap-1">
      <Link
        to="/activity"
        search={rowSearch(props)}
        className={cn(
          rowLink,
          'grid-cols-[1.375rem_minmax(0,1fr)_auto] gap-y-2.5 py-4 md:grid-cols-[1.375rem_minmax(0,1fr)_16rem_8rem]',
        )}
      >
        <CategoryIcon icon={row.icon} className="size-[1.375rem]" />
        <span className="min-w-0">
          <span className="block truncate font-medium">{row.name}</span>
          <span className="figures block text-sm text-muted">
            {formatMoney(row.net_spending)} of {formatMoney(row.available ?? '0')}
            {carry &&
              `, ${isNegative(carry) ? 'after' : 'including'} ${formatMoney(carry, { absolute: true })} ${isNegative(carry) ? 'overspent in' : 'left over from'} ${formatMonthName(addMonths(data.month, -1))}${isPlanned ? ' so far' : ''}`}
          </span>
          <Bills {...props} />
        </span>
        <BudgetStatus row={row} className="text-right font-medium md:order-1" />
        <span className="col-start-2 -col-end-1 md:col-auto">
          <BudgetBar row={row} />
        </span>
      </Link>
      <Button variant="ghost" size="sm" aria-label={`Edit budget for ${row.name}`} onClick={onEdit}>
        Edit
      </Button>
    </div>
  )
}

/** A category without a budget, with what it usually takes. */
function OtherRow(props: BudgetRowProps) {
  const { row, onEdit } = props
  const amounts = [
    !isZero(row.net_spending) && `${formatMoney(row.net_spending)} spent`,
    isUsual(row.recent_average) && `usually ${formatMoney(row.recent_average)}`,
  ].filter(Boolean)
  return (
    <div className="flex items-center gap-1">
      <Link
        to="/activity"
        search={rowSearch(props)}
        className={cn(rowLink, 'min-h-11 grid-cols-[1.375rem_minmax(0,1fr)] py-2 text-sm')}
      >
        <CategoryIcon icon={row.icon} className="size-[1.375rem]" />
        <span className="min-w-0 sm:flex sm:justify-between sm:gap-4">
          <span className="min-w-0">
            <span className="block truncate">{row.name}</span>
            <Bills {...props} />
          </span>
          <span className="figures block shrink-0 text-muted">{amounts.join(', ')}</span>
        </span>
      </Link>
      <Button
        variant="ghost"
        size="sm"
        className="text-accent hover:text-accent"
        aria-label={`Set budget for ${row.name}`}
        onClick={onEdit}
      >
        Set budget
      </Button>
    </div>
  )
}
