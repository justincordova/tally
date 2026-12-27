import { lazy, Suspense } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { Bank, CaretRight, Receipt, Repeat, Tray, TrendUp } from '@phosphor-icons/react'
import { dashboardQuery, plaidItemsQuery } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Dashboard } from '@/api/types'
import { BudgetBar, BudgetStatus } from '@/components/BudgetBar'
import { CategoryIcon } from '@/components/CategoryIcon'
import { Figure } from '@/components/Figure'
import { MonthChart } from '@/components/MonthChart'
import { MonthNav } from '@/components/MonthNav'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { RollingMoney } from '@/components/RollingMoney'
import { Section } from '@/components/Section'
import { SyncButton } from '@/components/SyncButton'
import { cn } from '@/lib/cn'
import { readMonth } from '@/lib/filters'
import {
  addMonths,
  daysBetween,
  formatDay,
  formatMonthName,
  monthOf,
  monthRange,
} from '@/lib/dates'
import { formatMoney, fromCents, isNegative, isZero, sumMoney, toCents } from '@/lib/money'

const CashFlowChart = lazy(() =>
  import('@/components/Charts').then((charts) => ({ default: charts.CashFlowChart })),
)
const NetWorthChart = lazy(() =>
  import('@/components/Charts').then((charts) => ({ default: charts.NetWorthChart })),
)

const route = getRouteApi('/')

export function OverviewPage() {
  const { today } = useSession()
  const navigate = route.useNavigate()
  const latest = monthOf(today)
  const { month = latest } = readMonth(route.useSearch(), latest)
  const { data: banks } = useQuery(plaidItemsQuery)
  const query = useQuery({
    ...dashboardQuery(month === latest ? undefined : month),
    placeholderData: keepPreviousData,
  })

  return (
    <>
      <PageHeader title="Overview">
        {banks && banks.items.length > 0 && <SyncButton className="max-sm:sr-only" />}
        <MonthNav
          month={month}
          latest={latest}
          onChange={(next) => void navigate({ search: next === latest ? {} : { month: next } })}
        />
      </PageHeader>
      <QueryState query={query}>
        {(data) => {
          if (hasActivity(data)) return <Report data={data} />
          if (data.net_worth === null) return <NoAccounts />
          return isBlank(data) ? <NoTransactions /> : <Report data={data} />
        }}
      </QueryState>
    </>
  )
}

const hasActivity = ({ cash_flow }: Dashboard) =>
  cash_flow.some(({ income, spending }) => !isZero(income) || !isZero(spending))

const isBlank = ({ is_current, left_to_spend, bills_due }: Dashboard) =>
  is_current && left_to_spend === null && bills_due.length === 0

function NoAccounts() {
  return (
    <Empty icon={Bank} title="Add an account to get started">
      <p>
        Connect a bank or import a CSV file. Your spending, bills, and budgets will show up here.
      </p>
      <Link to="/accounts" className="text-link">
        Go to Accounts
      </Link>
    </Empty>
  )
}

function NoTransactions() {
  return (
    <Empty icon={Receipt} title="No spending to show yet">
      <p>Import a CSV file or sync your bank, and this page fills in.</p>
      <Link to="/accounts" className="text-link">
        Go to Accounts
      </Link>
    </Empty>
  )
}

function Report({ data }: { data: Dashboard }) {
  const hasChanges = data.changes.length > 0
  const hasBudgets = data.available !== null
  const hasAside = hasChanges || data.is_current
  return (
    <div className="grid gap-x-10 gap-y-9 lg:grid-cols-6">
      <Section className={hasAside ? 'lg:col-span-4' : 'lg:col-span-6'}>
        <Headline data={data} />
        <MonthChart key={data.month} {...data} />
        {data.left_to_spend !== null && <BudgetNote data={data} />}
      </Section>
      {hasAside && (
        <div className="flex min-w-0 flex-col gap-8 lg:col-span-2">
          {hasChanges && (
            <Section title="What changed">
              <ul className="space-y-4 text-sm">
                {data.changes.map((change, index) => (
                  <li key={index} className="flex gap-3">
                    <ChangeMark type={change.type} />
                    <p className="min-w-0">
                      <Change change={change} month={data.month} isCurrent={data.is_current} />
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {data.is_current && <UpcomingBills bills={data.bills_due} />}
        </div>
      )}
      {hasBudgets && <ClosestBudgets data={data} />}
      <Section
        title="Cash flow"
        action={<MoreLink to="/spending">By category</MoreLink>}
        className={hasBudgets ? 'lg:col-span-3 xl:col-span-2' : 'lg:col-span-3'}
      >
        <Suspense fallback={<div className="h-48" />}>
          <CashFlowChart months={data.cash_flow} today={data.today} />
        </Suspense>
      </Section>
      {data.net_worth !== null && (
        <Section
          title="Net worth today"
          action={<MoreLink to="/accounts">Accounts</MoreLink>}
          className={hasBudgets ? 'lg:col-span-6 xl:col-span-2' : 'lg:col-span-3'}
        >
          <RollingMoney
            amount={data.net_worth}
            className="mb-2 font-display text-2xl font-semibold tracking-tight"
          />
          <Suspense fallback={<div className="h-48" />}>
            <NetWorthChart points={data.net_worth_history} added={data.net_worth_added} />
          </Suspense>
        </Section>
      )}
    </div>
  )
}

function MoreLink({
  to,
  children,
}: {
  to: '/recurring' | '/budgets' | '/accounts' | '/spending'
  children: string
}) {
  return (
    <Link
      to={to}
      className="group -mr-2 flex h-8 items-center gap-0.5 pointer-coarse:h-11 rounded-md pr-1 pl-2 text-sm text-muted transition-colors duration-150 hover:bg-raised active:bg-raised hover:text-ink"
    >
      {children}
      <CaretRight
        className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
        aria-hidden
      />
    </Link>
  )
}

const CHANGE_MARKS = {
  category_ahead: { icon: TrendUp, tone: 'text-warning' },
  price_increase: { icon: Repeat, tone: 'text-warning' },
  new_recurring: { icon: Repeat, tone: 'text-accent' },
  to_review: { icon: Tray, tone: 'text-accent' },
}

function ChangeMark({ type }: { type: keyof typeof CHANGE_MARKS }) {
  const { icon: Icon, tone } = CHANGE_MARKS[type]
  return <Icon weight="duotone" className={cn('size-[1.375rem] shrink-0', tone)} aria-hidden />
}

function Headline({ data }: { data: Dashboard }) {
  const { left_to_spend: left, is_current, month } = data
  if (left === null) {
    return (
      <div className="mb-6 space-y-1">
        <Figure
          size="overview"
          amount={data.net_spending}
          label={is_current ? 'spent so far' : 'spent'}
        />
        <p className="text-muted">
          <Link to="/budgets" search={is_current ? {} : { month }} className="text-link">
            Set a budget
          </Link>{' '}
          to see what's left to spend.
        </p>
      </div>
    )
  }
  const over = isNegative(left)
  const label = is_current
    ? over
      ? 'over budget'
      : 'left to spend'
    : over
      ? `over budget in ${formatMonthName(month)}`
      : `left over in ${formatMonthName(month)}`
  return (
    <div className="mb-6 space-y-1">
      <Figure size="overview" amount={left} label={label} over={over} />
      <p className="text-muted">
        {is_current ? (
          <>
            <Pace data={data} />
            <AfterBills data={data} />
          </>
        ) : (
          `${formatMoney(data.budgeted_spending ?? '0')} spent from your budgets.`
        )}
      </p>
    </div>
  )
}

/** What the figure at the top leaves out. */
function BudgetNote({ data }: { data: Dashboard }) {
  const { unbudgeted_spending: outside } = data
  if (isZero(outside)) return null
  return (
    <p className="mt-2 text-sm text-muted">
      {isNegative(outside)
        ? `${formatMoney(outside, { absolute: true })} came back outside your budgets.`
        : `${formatMoney(outside)} was spent outside your budgets and isn't shown.`}{' '}
      <Link
        to="/budgets"
        search={data.is_current ? {} : { month: data.month }}
        className="text-link"
      >
        See where
      </Link>
    </p>
  )
}

function Pace({ data }: { data: Dashboard }) {
  const { pace_difference: difference, today, month } = data
  const daysLeft = daysBetween(today, `${addMonths(month, 1)}-01`) - 1
  const days =
    daysLeft === 0
      ? 'on the last day of the month'
      : `with ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} to go`
  if (difference === null) return null
  if (isZero(difference)) return `Right on the expected pace, ${days}.`
  return `${formatMoney(difference, { absolute: true })} ${isNegative(difference) ? 'over' : 'under'} the expected pace, ${days}.`
}

/** Only bills in budgeted categories change what's left. */
function AfterBills({ data }: { data: Dashboard }) {
  const { left_to_spend: left, left_after_bills: after } = data
  if (after === null || left === null || isNegative(left) || after === left) return null
  const bills = formatMoney(fromCents(toCents(left) - toCents(after)))
  return (
    <span className="block">
      {isNegative(after)
        ? `${bills} of bills still due in your budgets will put you ${formatMoney(after, { absolute: true })} over.`
        : `${formatMoney(after)} left once ${bills} of bills in your budgets are paid.`}
    </span>
  )
}

interface ChangeProps {
  change: Dashboard['changes'][number]
  month: string
  isCurrent: boolean
}

function Change({ change, month, isCurrent }: ChangeProps) {
  switch (change.type) {
    case 'category_ahead': {
      const before = isCurrent ? 'the same days last month' : formatMonthName(addMonths(month, -1))
      return (
        <>
          <Link
            to="/activity"
            search={{ category: change.category_id, ...monthRange(month) }}
            className="font-medium underline decoration-control underline-offset-2"
          >
            {change.category}
          </Link>{' '}
          {isZero(change.spent_last_month)
            ? `is at ${formatMoney(change.spent)}, with nothing spent in ${before}.`
            : `is ${formatMoney(change.difference)} ahead of ${before} (${formatMoney(change.spent)}, up from ${formatMoney(change.spent_last_month)}).`}
        </>
      )
    }
    case 'price_increase':
      return (
        <>
          <Link
            to="/recurring"
            className="font-medium underline decoration-control underline-offset-2"
          >
            {change.merchant}
          </Link>{' '}
          went up from {formatMoney(change.old_amount, { absolute: true })} to{' '}
          {formatMoney(change.new_amount, { absolute: true })}.
        </>
      )
    case 'new_recurring':
      return (
        <>
          <Link
            to="/recurring"
            className="font-medium underline decoration-control underline-offset-2"
          >
            {change.merchant}
          </Link>{' '}
          looks like a new {change.cadence} charge of{' '}
          {formatMoney(change.amount, { absolute: true })}.
        </>
      )
    case 'to_review':
      return (
        <Link to="/review" className="font-medium underline decoration-control underline-offset-2">
          {change.count === 1
            ? '1 transaction is waiting for review.'
            : `${change.count} transactions are waiting for review.`}
        </Link>
      )
  }
}

function UpcomingBills({ bills }: { bills: Dashboard['bills_due'] }) {
  const total = sumMoney(bills.map(({ amount }) => amount))
  return (
    <Section title="Still due this month" action={<MoreLink to="/recurring">Recurring</MoreLink>}>
      {bills.length === 0 ? (
        <p className="text-sm text-muted">No more bills expected this month.</p>
      ) : (
        <ul className="divide-y divide-line">
          {bills.map((bill) => (
            <li
              key={`${bill.series_id}-${bill.expected_on}`}
              className="flex items-center justify-between gap-4 py-2.5 last:pb-0"
            >
              <span className="min-w-0">
                <Link
                  to="/activity"
                  search={{ series: bill.series_id }}
                  className="block truncate text-sm font-medium decoration-control underline-offset-2 hover:underline"
                >
                  {bill.merchant}
                </Link>
                <span className={cn('text-sm text-muted', bill.overdue && 'text-warning')}>
                  {bill.overdue ? 'Expected ' : ''}
                  {formatDay(bill.expected_on)}
                  {bill.overdue ? ', not seen yet' : ''}
                </span>
              </span>
              <span className="figures font-medium whitespace-nowrap">
                {formatMoney(bill.amount, { absolute: true })}
              </span>
            </li>
          ))}
          {bills.length > 1 && (
            <li className="flex justify-between gap-4 pt-2.5 text-sm text-muted">
              Total
              <span className="figures font-medium">{formatMoney(total, { absolute: true })}</span>
            </li>
          )}
        </ul>
      )}
    </Section>
  )
}

function ClosestBudgets({ data }: { data: Dashboard }) {
  return (
    <Section
      title="Budgets closest to their limit"
      action={<MoreLink to="/budgets">Budgets</MoreLink>}
      className="lg:col-span-3 xl:col-span-2"
    >
      {data.closest_budgets.length === 0 ? (
        <p className="text-sm text-muted">Nothing spent from your budgets yet.</p>
      ) : (
        <ul className="-my-1">
          {data.closest_budgets.map((row) => (
            <li key={row.category_id}>
              <Link
                to="/activity"
                search={{ category: row.category_id, ...monthRange(data.month) }}
                className="-mx-2 flex gap-3 rounded-md px-2 py-2 transition-colors duration-100 hover:bg-raised active:bg-raised"
              >
                <CategoryIcon icon={row.icon} className="size-[1.375rem]" />
                <span className="min-w-0 flex-1 space-y-2">
                  <span className="flex justify-between gap-4 text-sm">
                    <span className="truncate font-medium">{row.name}</span>
                    <BudgetStatus row={row} />
                  </span>
                  <BudgetBar row={row} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
