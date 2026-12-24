import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarDots } from '@phosphor-icons/react'
import { recurringQuery, useDismissSeries } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Series } from '@/api/types'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { RollingMoney } from '@/components/RollingMoney'
import { Button } from '@/components/ui/button'
import { formatDay, formatFullDay, relativeDay } from '@/lib/dates'
import { formatMoney, sumMoney } from '@/lib/money'

const CADENCE = { weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' }

export function RecurringPage() {
  const query = useQuery(recurringQuery)
  return (
    <>
      <PageHeader
        title="Recurring"
        description="Bills and subscriptions Tally found in your transactions, next one first."
      />
      <QueryState query={query}>{(series) => <SeriesLists series={series} />}</QueryState>
    </>
  )
}

function SeriesLists({ series }: { series: Series[] }) {
  const active = series
    .filter(({ status, dismissed }) => status === 'active' && !dismissed)
    .sort((a, b) => a.next_date.localeCompare(b.next_date))
  const ended = series.filter(({ status, dismissed }) => status === 'ended' && !dismissed)
  const dismissed = series.filter((row) => row.dismissed)

  if (series.length === 0) {
    return (
      <Empty icon={CalendarDots} title="No recurring charges found yet">
        <p>Tally looks for charges that repeat weekly, monthly, or yearly at a steady price.</p>
      </Empty>
    )
  }
  return (
    <div className="space-y-8">
      {active.length > 0 ? (
        <div className="space-y-5">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <RollingMoney
              amount={sumMoney(active.map(({ monthly_amount }) => monthly_amount))}
              absolute
              className="font-display text-[2.75rem] font-semibold tracking-[-0.03em]"
            />
            <span className="text-lg text-muted">in a typical month</span>
          </p>
          <List rows={active} />
        </div>
      ) : (
        <p className="text-muted">
          Nothing is due.{ended.length > 0 && ' Charges that stopped are listed below.'}
        </p>
      )}
      {ended.length > 0 && (
        <Group title="Stopped" note="These haven't charged you when expected.">
          <List rows={ended} />
        </Group>
      )}
      {dismissed.length > 0 && (
        <Group title="Not recurring" note="You marked these, so they never count as bills.">
          <List rows={dismissed} />
        </Group>
      )}
    </div>
  )
}

function Group({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-semibold tracking-tight">{title}</h2>
      <p className="mb-3 text-sm text-muted">{note}</p>
      {children}
    </section>
  )
}

function List({ rows }: { rows: Series[] }) {
  const { today } = useSession()
  const dismiss = useDismissSeries()
  return (
    <ul className="rows">
      {rows.map((row) => {
        const current = row.status === 'active' && !row.dismissed
        return (
          <li
            key={row.id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 px-3 py-3.5 text-sm md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_7rem_8.5rem]"
          >
            <div className="min-w-0">
              <Link
                to="/activity"
                // Charges that stopped may no longer be linked to their series.
                search={row.status === 'active' ? { series: row.id } : { q: row.merchant }}
                className="block truncate text-[0.9375rem] font-medium underline-offset-2 hover:underline"
              >
                {row.merchant}
              </Link>
              <p className="text-sm text-muted">{CADENCE[row.cadence]}</p>
            </div>
            <p className="figures text-right text-[0.9375rem] font-medium md:order-1">
              {formatMoney(row.expected_amount, { absolute: true })}
            </p>
            <div className="text-sm">
              {current ? (
                <p>
                  {formatDay(row.next_date)}{' '}
                  <span className={row.next_date < today ? 'text-warning' : 'text-muted'}>
                    ({row.next_date < today ? 'expected ' : ''}
                    {relativeDay(row.next_date, today)})
                  </span>
                </p>
              ) : (
                <p className="text-muted">Last charged {formatFullDay(row.last_date)}</p>
              )}
              <PriceChange row={row} />
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="justify-self-end text-muted md:order-2"
              aria-disabled={dismiss.isPending}
              aria-label={
                row.dismissed ? `Restore ${row.merchant}` : `Not recurring: ${row.merchant}`
              }
              onClick={() =>
                !dismiss.isPending && dismiss.mutate({ id: row.id, dismissed: !row.dismissed })
              }
            >
              {row.dismissed ? 'Restore' : 'Not recurring'}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

function PriceChange({ row }: { row: Series }) {
  if (row.previous_amount === null || row.price_changed_on === null) return null
  const wentUp = Math.abs(Number(row.expected_amount)) > Math.abs(Number(row.previous_amount))
  return (
    <p className="text-muted">
      {wentUp ? 'Up' : 'Down'} from {formatMoney(row.previous_amount, { absolute: true })} on{' '}
      {formatFullDay(row.price_changed_on)}
    </p>
  )
}
