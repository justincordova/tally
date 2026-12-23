import { useState, type CSSProperties, type PointerEvent } from 'react'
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
 * One bar per day, grouped into weeks. Heights use a square root so one
 * large bill doesn't flatten every other day.
 */
export function MonthStrip({ daily, bills_due, today }: StripData) {
  const [firstDraw] = useState(() => !drawn)
  const [selected, setSelected] = useState<string | null>(null)
  // Days are too narrow to tap exactly, so a finger picks a day and a larger link opens it.
  const [touching, setTouching] = useState(false)

  function selectUnderFinger(event: PointerEvent<HTMLElement>) {
    const isTouch = event.pointerType === 'touch'
    if (event.type === 'pointerdown') setTouching(isTouch)
    if (!isTouch) return
    // A finger stays tied to the element it started on, so look up the one below it now.
    const target =
      event.type === 'pointerdown'
        ? event.target
        : document.elementFromPoint(event.clientX, event.clientY)
    const day = target instanceof Element && target.closest<HTMLElement>('[data-day]')
    if (day) setSelected(day.dataset.day ?? null)
  }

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
        className={cn('flex h-36 touch-pan-y items-stretch', firstDraw && 'strip-drawing')}
        onAnimationEnd={() => (drawn = true)}
        onPointerDown={selectUnderFinger}
        onPointerMove={selectUnderFinger}
        onPointerLeave={(event) => event.pointerType !== 'touch' && setSelected(null)}
        onClickCapture={(event) => {
          // Keyboard clicks have no detail, and still open the day.
          if (touching && event.detail > 0) event.preventDefault()
        }}
      >
        {days.map((day, index) => {
          const due = billTotal(day)
          const isToday = day.date === today
          return (
            <li
              key={day.date}
              data-day={day.date}
              className={cn('flex-1', index > 0 && weekday(day.date) === 0 && 'ml-1 sm:ml-2.5')}
            >
              <Link
                to="/activity"
                draggable={false}
                search={{ from: day.date, to: day.date }}
                aria-label={describe(day)}
                aria-current={isToday ? 'date' : undefined}
                onPointerEnter={(event) => event.pointerType !== 'touch' && setSelected(day.date)}
                onFocus={() => setSelected(day.date)}
                onBlur={() => !touching && setSelected(null)}
                className="group flex h-full flex-col items-center outline-offset-0"
              >
                <span className="flex min-h-0 w-full flex-1 items-end justify-center gap-px px-px group-focus-visible:bg-raised sm:gap-0.5">
                  {!day.future && (
                    <span
                      className={cn(
                        'strip-stroke w-full max-w-4 rounded-[3px] transition-colors duration-150 group-hover:bg-accent sm:rounded',
                        isZero(day.amount)
                          ? 'bg-control/60'
                          : isToday || day.date === selected
                            ? 'bg-accent'
                            : 'bg-accent/35',
                      )}
                      style={stroke(Number(day.amount), index)}
                    />
                  )}
                  {due > 0 && (
                    <span
                      className={cn(
                        'strip-stroke w-full max-w-4 rounded-[3px] border-[1.5px] border-dashed border-accent bg-accent-soft sm:rounded',
                        day.bills.some((bill) => bill.overdue) && 'border-warning bg-warning/10',
                      )}
                      style={stroke(due, index)}
                    />
                  )}
                  {day.future && due === 0 && (
                    <span className="mb-px h-1 w-full max-w-4 rounded-full bg-raised" />
                  )}
                </span>
                <span
                  className={cn(
                    'figures mt-1.5 h-4 text-[0.6875rem] leading-4 text-muted',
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
      <div className="figures mt-3 flex flex-wrap items-center justify-between gap-x-6 text-sm text-muted">
        <p aria-hidden>{shown ? describe(shown) : 'Choose a day to see its transactions'}</p>
        {touching && selected && (
          <Link
            to="/activity"
            search={{ from: selected, to: selected }}
            className="flex h-11 items-center font-medium text-accent underline underline-offset-2"
          >
            See transactions on {formatDay(selected)}
          </Link>
        )}
        {bills_due.length > 0 && (
          <p className="flex items-center gap-2">
            <span
              className="size-3 rounded-[3px] border-[1.5px] border-dashed border-accent bg-accent-soft"
              aria-hidden
            />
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
