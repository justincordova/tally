import { useState, type CSSProperties } from 'react'
import { Link } from '@tanstack/react-router'
import type { Dashboard } from '@/api/types'
import { cn } from '@/lib/cn'
import { formatDay, formatLongDay, weekday } from '@/lib/dates'
import { formatMoney, isZero } from '@/lib/money'

type StripData = Pick<Dashboard, 'daily' | 'bills_due' | 'today'>

interface StripDay {
  date: string
  amount: string
  bills: Dashboard['bills_due']
  future: boolean
}

function describe({ date, amount, bills, future }: StripDay): string {
  const parts = []
  if (!future) parts.push(isZero(amount) ? 'nothing spent' : `${formatMoney(amount)} spent`)
  for (const bill of bills) {
    const money = formatMoney(bill.amount, { absolute: true })
    parts.push(
      `${bill.merchant} ${money} ${bill.overdue ? `was due ${formatDay(bill.expected_on)}` : 'due'}`,
    )
  }
  if (parts.length === 0) parts.push('nothing due')
  return `${formatLongDay(date)}: ${parts.join(', ')}`
}

let drawn = false

/**
 * One stroke per day, like tally marks grouped into weeks. Heights use a square root so one
 * large bill doesn't flatten every other day.
 */
export function MonthStrip({ daily, bills_due, today }: StripData) {
  const [firstDraw] = useState(() => !drawn)
  const [selected, setSelected] = useState<string | null>(null)

  const days: StripDay[] = daily.map(({ date, amount }) => ({
    date,
    amount,
    bills: bills_due.filter((bill) => bill.date === date),
    future: date > today,
  }))
  const billTotal = ({ bills }: StripDay) =>
    bills.reduce((sum, bill) => sum + Math.abs(Number(bill.amount)), 0)
  const largest = Math.max(1, ...days.flatMap((day) => [Number(day.amount), billTotal(day)]))
  const stroke = (amount: number, index: number) =>
    ({
      height: `${Math.max(Math.sqrt(amount / largest) * 100, 4)}%`,
      '--index': index,
    }) as CSSProperties

  const shown =
    days.find(({ date }) => date === selected) ??
    days.find(({ date }) => date === today) ??
    undefined

  return (
    <section aria-label="Spending by day">
      <ol
        className={cn('flex h-32 items-stretch', firstDraw && 'strip-drawing')}
        onAnimationEnd={() => (drawn = true)}
        onPointerLeave={() => setSelected(null)}
      >
        {days.map((day, index) => {
          const due = billTotal(day)
          const isToday = day.date === today
          return (
            <li
              key={day.date}
              className={cn('flex-1', index > 0 && weekday(day.date) === 0 && 'ml-1.5 sm:ml-3')}
            >
              <Link
                to="/activity"
                search={{ from: day.date, to: day.date }}
                aria-label={describe(day)}
                aria-current={isToday ? 'date' : undefined}
                onPointerEnter={() => setSelected(day.date)}
                onFocus={() => setSelected(day.date)}
                onBlur={() => setSelected(null)}
                className="group flex h-full flex-col items-center outline-offset-0"
              >
                <span className="flex min-h-0 w-full flex-1 items-end justify-center gap-0.5 rounded-t group-hover:bg-line/40">
                  {!day.future && (
                    <span
                      className={cn(
                        'strip-stroke w-[3px] rounded-full sm:w-1',
                        isZero(day.amount) ? 'bg-control/50' : isToday ? 'bg-accent' : 'bg-ink',
                      )}
                      style={stroke(Number(day.amount), index)}
                    />
                  )}
                  {due > 0 && (
                    <span
                      className={cn(
                        'strip-stroke w-[5px] rounded-full border-[1.5px] border-accent sm:w-1.5',
                        day.bills.some((bill) => bill.overdue) && 'border-warning',
                      )}
                      style={stroke(due, index)}
                    />
                  )}
                  {day.future && due === 0 && (
                    <span className="mb-px size-[3px] rounded-full bg-control" />
                  )}
                </span>
                <span
                  className={cn(
                    'mt-1 h-4 text-[0.6875rem] leading-4 text-muted',
                    isToday && 'font-semibold text-accent',
                  )}
                  aria-hidden
                >
                  {isToday || (index % 7 === 0 && !isNear(day.date, today))
                    ? Number(day.date.slice(8))
                    : ''}
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
      <div className="mt-2 flex min-h-10 flex-wrap justify-between gap-x-6 text-sm text-muted">
        <p aria-hidden>{shown ? describe(shown) : 'Choose a day to see its transactions'}</p>
        {bills_due.length > 0 && (
          <p className="flex items-center gap-2">
            <span className="h-3.5 w-1.5 rounded-full border-[1.5px] border-accent" aria-hidden />
            Bill still due
          </p>
        )}
      </div>
    </section>
  )
}

/** Leaves out a date label that would collide with today's. */
function isNear(day: string, today: string): boolean {
  return Math.abs(Date.parse(day) - Date.parse(today)) < 2 * 86_400_000
}
