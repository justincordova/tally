import { lazy, Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ArrowsClockwise, Bank, CaretRight, Repeat, Tray, TrendUp } from '@phosphor-icons/react'
import { dashboardQuery, plaidItemsQuery, useSync } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Dashboard } from '@/api/types'
import { BudgetBar, BudgetStatus } from '@/components/BudgetBar'
import { Section } from '@/components/Section'
import { CategoryIcon } from '@/components/CategoryIcon'
import { MonthNav } from '@/components/MonthNav'
import { MonthChart } from '@/components/MonthChart'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { RollingMoney } from '@/components/RollingMoney'
import { Meter } from '@/components/Meter'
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
      <ArrowsClockwise className={cn(sync.isPending && 'animate-spin')} />
      {sync.isPending ? 'Syncing' : 'Sync now'}
    </Button>
  )
}

function FirstRun() {
  return (
    <Empty icon={Bank} title="Add an account to get started">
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
    <div className="grid gap-x-10 gap-y-9 lg:grid-cols-6">
      <Section index={0} className="slab px-5 py-5 sm:px-7 sm:py-6 lg:col-span-6">
        <Headline data={data} />
      </Section>
      <Section
        title={
          data.is_current ? 'Spending this month' : `Spending in ${formatMonthName(data.month)}`
        }
        index={1}
        className={hasAside ? 'lg:col-span-4' : 'lg:col-span-6'}
      >
        <MonthChart key={data.month} {...data} />
        {data.left_to_spend !== null && <BudgetNote data={data} />}
      </Section>
      {hasAside && (
        <div className="flex min-w-0 flex-col gap-8 lg:col-span-2">
          {hasChanges && (
            <Section title="What changed" index={2}>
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
      <ClosestBudgets data={data} />
      <Section title="Cash flow" index={4} className="lg:col-span-3 xl:col-span-2">
        <Suspense fallback={<div className="h-48" />}>
          <CashFlowChart months={data.cash_flow} />
        </Suspense>
      </Section>
      {data.net_worth !== null && (
        <Section
          title="Net worth today"
          action={<MoreLink to="/accounts">Accounts</MoreLink>}
          index={5}
          className="lg:col-span-6 xl:col-span-2"
        >
          <RollingMoney
            amount={data.net_worth}
            className="mb-2 font-display text-2xl font-semibold tracking-tight"
          />
          <Suspense fallback={<div className="h-48" />}>
            <NetWorthChart points={data.net_worth_history} />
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
  to: '/recurring' | '/budgets' | '/accounts'
  children: string
}) {
  return (
    <Link
      to={to}
      className="group -mr-2 flex h-8 items-center gap-0.5 rounded-md pr-1 pl-2 text-sm text-muted transition-colors duration-150 hover:bg-raised hover:text-ink"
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
  to_review: { icon: Tray, tone: 'text-accent' },
}

function ChangeMark({ type }: { type: keyof typeof CHANGE_MARKS }) {
  const { icon: Icon, tone } = CHANGE_MARKS[type]
  return <Icon weight="duotone" className={cn('size-[1.375rem] shrink-0', tone)} aria-hidden />
}

/** The figure on the left and what it means on the right, stacked on small screens. */
const HEADLINE =
  'grid items-center gap-x-12 gap-y-4 md:grid-cols-[auto_minmax(0,24rem)] md:justify-between'

function Headline({ data }: { data: Dashboard }) {
  const { left_to_spend: left, is_current, month } = data
  if (left === null) {
    return (
      <div className={HEADLINE}>
        <Figure amount={data.net_spending} label={is_current ? 'spent so far' : 'spent'} />
        <p className="text-muted">
          <Link
            to="/budgets"
            search={is_current ? {} : { month }}
            className="font-medium text-accent underline underline-offset-2"
          >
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
    <div className={HEADLINE}>
      <Figure amount={left} label={label} over={over} />
      <div className="space-y-3">
        <BudgetMeter data={data} over={over} />
        <p className="text-sm">
          {is_current ? (
            <Pace data={data} />
          ) : (
            `${formatMoney(data.budgeted_spending ?? '0')} spent from your budgets.`
          )}
        </p>
      </div>
    </div>
  )
}

/** What the figure at the top leaves out. */
function BudgetNote({ data }: { data: Dashboard }) {
  const { is_current, unbudgeted_spending: outside } = data
  if (!is_current && isZero(outside)) return null
  return (
    <p className="mt-2 text-sm text-muted">
      {is_current && "Left to spend doesn't deduct upcoming bills. "}
      {!isZero(outside) &&
        (isNegative(outside)
          ? `${formatMoney(outside, { absolute: true })} came back outside your budgets.`
          : `${formatMoney(outside)} was spent outside your budgets.`)}
    </p>
  )
}

function Figure({ amount, label, over }: { amount: string; label: string; over?: boolean }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3">
      <RollingMoney
        amount={amount}
        absolute={over}
        className={cn(
          'font-display text-[clamp(2.75rem,9vw,4rem)] font-semibold tracking-[-0.035em]',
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
    <Section
      title="Still due this month"
      action={<MoreLink to="/recurring">Recurring</MoreLink>}
      index={2}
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
    </Section>
  )
}

function ClosestBudgets({ data }: { data: Dashboard }) {
  return (
    <Section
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
            <li key={row.category_id} className="flex gap-3">
              <CategoryIcon icon={row.icon} className="size-[1.375rem]" />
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
    </Section>
  )
}
