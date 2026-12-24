import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarDots, CheckCircle } from '@phosphor-icons/react'
import { recurringQuery, useDismissSeries } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Series } from '@/api/types'
import { Figure } from '@/components/Figure'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { formatDay, formatFullDay, monthOf, relativeDay } from '@/lib/dates'
import { formatMoney, sumMoney } from '@/lib/money'
import { showNotice } from '@/lib/notice'

const CADENCE: Record<Series['cadence'], string> = {
  weekly: 'Every week',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  half_yearly: 'Every 6 months',
  yearly: 'Every year',
}

export function RecurringPage() {
  const query = useQuery(recurringQuery)
  return (
    <>
      <PageHeader
        title="Recurring"
        description="Bills and subscriptions Tally found in your transactions."
      />
      <QueryState query={query}>{(series) => <SeriesLists series={series} />}</QueryState>
    </>
  )
}

function SeriesLists({ series }: { series: Series[] }) {
  const month = monthOf(useSession().today)
  const dismiss = useDismissSeries()
  const saving = dismiss.isPending ? dismiss.variables.id : null

  function toggle({ id, merchant, dismissed }: Series) {
    const offerUndo = () =>
      showNotice({
        message: `${merchant} no longer counts as a bill.`,
        tone: 'info',
        action: { label: 'Undo', run: () => dismiss.mutate({ id, dismissed: false }) },
      })
    dismiss.mutate({ id, dismissed: !dismissed }, { onSuccess: dismissed ? undefined : offerUndo })
  }
  const list = { saving, onToggle: toggle }
  const active = series
    .filter(({ status, dismissed }) => status === 'active' && !dismissed)
    .sort((a, b) => a.next_date.localeCompare(b.next_date))
  const due = active.filter(({ next_date }) => monthOf(next_date) <= month)
  const paid = active.filter((row) => !due.includes(row) && monthOf(row.last_date) === month)
  const later = active.filter((row) => !due.includes(row) && !paid.includes(row))
  const ended = series.filter(({ status, dismissed }) => status === 'ended' && !dismissed)
  const dismissed = series.filter((row) => row.dismissed)

  if (series.length === 0) {
    return (
      <Empty icon={CalendarDots} title="No recurring charges found yet">
        <p>
          Tally looks for charges that repeat every week, month, few months, or year at a steady
          price.
        </p>
      </Empty>
    )
  }
  return (
    <div className="space-y-8">
      {active.length > 0 ? (
        <>
          <Figure
            amount={sumMoney(active.map(({ monthly_amount }) => monthly_amount))}
            absolute
            label="in a typical month"
          />
          {due.length > 0 && (
            <Group title="Still due this month">
              <List rows={due} {...list} />
            </Group>
          )}
          {paid.length > 0 && (
            <Group title="Paid this month">
              <List rows={paid} paid {...list} />
            </Group>
          )}
          {later.length > 0 && (
            <Group title="Later">
              <List rows={later} {...list} />
            </Group>
          )}
        </>
      ) : (
        <p className="text-muted">
          Nothing is due.{ended.length > 0 && ' Charges that stopped are listed below.'}
        </p>
      )}
      {ended.length > 0 && (
        <Group title="Stopped" note="These haven't charged you when expected.">
          <List rows={ended} {...list} />
        </Group>
      )}
      {dismissed.length > 0 && (
        <Group title="Not recurring" note="You marked these, so they never count as bills.">
          <List rows={dismissed} {...list} />
        </Group>
      )}
    </div>
  )
}

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-semibold tracking-tight">{title}</h2>
      {note && <p className="text-sm text-muted">{note}</p>}
      <div className="h-3" />
      {children}
    </section>
  )
}

interface ListProps {
  rows: Series[]
  paid?: boolean
  /** The one being changed right now. */
  saving: number | null
  onToggle: (series: Series) => void
}

/** The row is about to move to another list, so the keyboard continues at the one next to it. */
function focusNextRow(button: HTMLElement) {
  const row = button.closest('li')
  const next = row?.nextElementSibling ?? row?.previousElementSibling
  next?.querySelector('button')?.focus()
}

function List({ rows, paid = false, saving, onToggle }: ListProps) {
  const { today } = useSession()
  return (
    <ul className="rows">
      {rows.map((row) => {
        const current = row.status === 'active' && !row.dismissed
        return (
          <li
            key={row.id}
            className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 px-3 py-3.5 text-sm md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_8.5rem_7rem]"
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
              <p className="text-sm text-muted">
                {CADENCE[row.cadence]}
                {row.is_new && current && <span className="font-medium text-accent"> New</span>}
              </p>
            </div>
            <p className="figures text-right text-[0.9375rem] font-medium md:order-2">
              {formatMoney(row.expected_amount, { absolute: true })}
            </p>
            <div className="text-sm">
              {paid ? (
                <p className="flex items-center gap-1.5">
                  <CheckCircle weight="fill" className="size-4 text-accent" aria-hidden />
                  {formatDay(row.last_date)}
                  <span className="text-muted">(next {formatDay(row.next_date)})</span>
                </p>
              ) : current ? (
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
              className={cn(
                'justify-self-end text-muted transition-[background-color,color,opacity] md:order-1',
                // Rarely needed, so it only shows up for the row in hand.
                !row.dismissed && 'md:pointer-fine:not-focus-visible:not-group-hover:opacity-0',
              )}
              pending={saving === row.id}
              aria-label={
                row.dismissed ? `Restore ${row.merchant}` : `Not recurring: ${row.merchant}`
              }
              onClick={(event) => {
                focusNextRow(event.currentTarget)
                onToggle(row)
              }}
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
