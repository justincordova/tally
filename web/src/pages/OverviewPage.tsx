import { lazy, Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ChevronRight, Inbox, Landmark, RefreshCw, Repeat, TrendingUp } from 'lucide-react'
import { dashboardQuery, plaidItemsQuery, useSync } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Dashboard } from '@/api/types'
import { BudgetBar, BudgetStatus, Meter } from '@/components/BudgetBar'
import { Card } from '@/components/Card'
import { CategoryTile } from '@/components/CategoryIcon'
import { MonthNav } from '@/components/MonthNav'
import { MonthStrip } from '@/components/MonthStrip'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { RollingMoney } from '@/components/RollingMoney'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import {
  addMonths,
  daysBetween,
  formatDay,
  formatMonth,
  formatMonthName,
  monthOf,
  monthRange,
} from '@/lib/dates'
import { formatMoney, isNegative, isZero } from '@/lib/money'

const CashFlowChart = lazy(() =>
  import('@/components/Charts').then((charts) => ({ default: charts.CashFlowChart })),
)
const NetWorthChart = lazy(() =>
  import('@/components/Charts').then((charts) => ({ default: charts.NetWorthChart })),
)

const route = getRouteApi('/')

export function OverviewPage() {
  const { today } = useSession()
  const { month = monthOf(today) } = route.useSearch()
  const navigate = route.useNavigate()
  const latest = monthOf(today)
  const query = useQuery(dashboardQuery(month === latest ? undefined : month))

  return (
    <>
      <PageHeader title="Overview">
        <MonthNav
          month={month}
          latest={latest}
          onChange={(next) => void navigate({ search: next === latest ? {} : { month: next } })}
        />
        <SyncButton />
      </PageHeader>
      <QueryState query={query}>
        {(data) =>
          data.net_worth === null && !hasActivity(data) ? <FirstRun /> : <Report data={data} />
        }
      </QueryState>
    </>
  )
}

const hasActivity = ({ cash_flow }: Dashboard) =>
  cash_flow.some(({ income, spending }) => !isZero(income) || !isZero(spending))

function SyncButton() {
  const { data } = useQuery(plaidItemsQuery)
  const sync = useSync()
  if (!data?.items.length) return null
  return (
    <Button variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}>
      <RefreshCw className={cn(sync.isPending && 'animate-spin')} />
      {sync.isPending ? 'Syncing' : 'Sync now'}
    </Button>
  )
}

function FirstRun() {
  return (
    <Empty icon={Landmark} title="Add an account to get started">
      <p>
        Connect a bank or import a CSV file. Your spending, bills, and budgets will show up here.
      </p>
      <Link to="/accounts" className="font-medium text-accent underline underline-offset-2">
        Go to Accounts
      </Link>
    </Empty>
  )
}

function Report({ data }: { data: Dashboard }) {
  const hasChanges = data.changes.length > 0
  const hasAside = hasChanges || data.is_current
  return (
    <div className="grid gap-4 lg:grid-cols-6">
      <Card index={0} className={hasAside ? 'lg:col-span-4' : 'lg:col-span-6'}>
        <Headline data={data} />
        <div className="mt-7">
          <MonthStrip key={data.month} {...data} />
        </div>
      </Card>
      {hasAside && (
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          {hasChanges && (
            <Card title="What changed" index={1}>
              <ul className="space-y-4 text-sm">
                {data.changes.map((change, index) => (
                  <li key={index} className="flex gap-3">
                    <ChangeMark type={change.type} />
                    <p className="min-w-0 pt-1.5">
                      <Change change={change} month={data.month} isCurrent={data.is_current} />
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {data.is_current && <UpcomingBills bills={data.bills_due} />}
        </div>
      )}
      <ClosestBudgets data={data} />
      <Card title="Cash flow" index={4} className="lg:col-span-3 xl:col-span-2">
        <Suspense fallback={<div className="h-48" />}>
          <CashFlowChart months={data.cash_flow} />
        </Suspense>
      </Card>
      {data.net_worth !== null && (
        <Card
          title="Net worth today"
          action={<MoreLink to="/accounts">Accounts</MoreLink>}
          index={5}
          className="lg:col-span-6 xl:col-span-2"
        >
          <RollingMoney
            amount={data.net_worth}
            className="mb-2 text-2xl font-semibold tracking-tight"
          />
          <Suspense fallback={<div className="h-48" />}>
            <NetWorthChart points={data.net_worth_history} />
          </Suspense>
        </Card>
      )}
    </div>
  )
}

function MoreLink({
  to,
  children,
}: {
  to: '/recurring' | '/budgets' | '/accounts'
  children: string
}) {
  return (
    <Link
      to={to}
      className="group -mr-2 flex h-8 items-center gap-0.5 rounded-md pr-1 pl-2 text-sm text-muted transition-colors duration-150 hover:bg-raised hover:text-ink"
    >
      {children}
      <ChevronRight
        className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
        aria-hidden
      />
    </Link>
  )
}

const CHANGE_MARKS = {
  category_ahead: { icon: TrendingUp, tone: 'bg-warning/10 text-warning' },
  price_increase: { icon: Repeat, tone: 'bg-warning/10 text-warning' },
  to_review: { icon: Inbox, tone: 'bg-accent-soft text-accent' },
}

function ChangeMark({ type }: { type: keyof typeof CHANGE_MARKS }) {
  const { icon: Icon, tone } = CHANGE_MARKS[type]
  return (
    <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', tone)} aria-hidden>
      <Icon className="size-4" />
    </span>
  )
}

function Headline({ data }: { data: Dashboard }) {
  const { left_to_spend: left, is_current, month } = data
  if (left === null) {
    return (
      <section>
        <Figure amount={data.net_spending} label={is_current ? 'spent so far' : 'spent'} />
        <p className="mt-2 text-muted">
          <Link
            to="/budgets"
            search={is_current ? {} : { month }}
            className="font-medium text-accent underline underline-offset-2"
          >
            Set a budget
          </Link>{' '}
          to see what's left to spend.
        </p>
      </section>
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
    <section>
      <Figure amount={left} label={label} over={over} />
      <BudgetMeter data={data} over={over} />
      <p className="mt-4">
        {is_current ? (
          <Pace data={data} />
        ) : (
          `${formatMoney(data.budgeted_spending ?? '0')} spent from your budgets.`
        )}
      </p>
      <p className="mt-1 text-sm text-muted">
        {is_current && 'Upcoming bills are not deducted. '}
        {!isZero(data.unbudgeted_spending) && (
          <>
            {isNegative(data.unbudgeted_spending)
              ? `${formatMoney(data.unbudgeted_spending, { absolute: true })} came back outside your budgets.`
              : `Another ${formatMoney(data.unbudgeted_spending)} was spent outside your budgets.`}
          </>
        )}
      </p>
    </section>
  )
}

function Figure({ amount, label, over }: { amount: string; label: string; over?: boolean }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3">
      <RollingMoney
        amount={amount}
        absolute={over}
        className={cn(
          'text-[clamp(2.5rem,8vw,3.5rem)] font-semibold tracking-[-0.035em]',
          over && 'text-over',
        )}
      />
      <span className="text-lg text-muted">{label}</span>
    </p>
  )
}

/** How much of the budgets is used, with a mark where spending is expected to be today. */
function BudgetMeter({ data, over }: { data: Dashboard; over: boolean }) {
  const spent = Number(data.budgeted_spending)
  const total = spent + Number(data.left_to_spend)
  if (total <= 0) return null
  const { pace_difference: difference } = data
  return (
    <Meter
      className="mt-4 h-2"
      share={spent / total}
      status={over ? 'over' : 'on_track'}
      expected={difference === null ? null : (spent + Number(difference)) / total}
    />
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

interface ChangeProps {
  change: Dashboard['changes'][number]
  month: string
  isCurrent: boolean
}

function Change({ change, month, isCurrent }: ChangeProps) {
  switch (change.type) {
    case 'category_ahead':
      return (
        <>
          <Link
            to="/activity"
            search={{ category: change.category_id, ...monthRange(month) }}
            className="font-medium underline decoration-control underline-offset-2"
          >
            {change.category}
          </Link>{' '}
          is {formatMoney(change.difference)} ahead of{' '}
          {isCurrent ? 'the same days last month' : formatMonthName(addMonths(month, -1))}.
        </>
      )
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
  return (
    <Card
      title="Still due this month"
      action={<MoreLink to="/recurring">Recurring</MoreLink>}
      index={2}
      className="flex-1"
    >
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
                <span className="block truncate text-sm font-medium">{bill.merchant}</span>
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
        </ul>
      )}
    </Card>
  )
}

function ClosestBudgets({ data }: { data: Dashboard }) {
  return (
    <Card
      title="Budgets closest to their limit"
      action={<MoreLink to="/budgets">Budgets</MoreLink>}
      index={3}
      className="lg:col-span-3 xl:col-span-2"
    >
      {data.closest_budgets.length === 0 ? (
        <p className="text-sm text-muted">No budgets for {formatMonth(data.month)}.</p>
      ) : (
        <ul className="space-y-4 pt-1">
          {data.closest_budgets.map((row) => (
            <li key={row.category_id} className="flex items-center gap-3">
              <CategoryTile icon={row.icon} />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="flex justify-between gap-4 text-sm">
                  <span className="truncate font-medium">{row.name}</span>
                  <BudgetStatus row={row} />
                </p>
                <BudgetBar row={row} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
