import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Link } from '@tanstack/react-router'
import type { Dashboard } from '@/api/types'
import { cn } from '@/lib/cn'
import { formatDay, formatLongDay } from '@/lib/dates'
import { formatMoney, fromCents, isNegative, isZero, toCents } from '@/lib/money'

type ChartData = Pick<Dashboard, 'daily' | 'bills_due' | 'today' | 'available' | 'left_to_spend'>

interface ChartDay {
  date: string
  amount: string
  /** The part in budgeted categories, which is what the line shows. */
  budgeted: string | null
  bills: Dashboard['bills_due']
  future: boolean
}

function describe(
  { date, amount, budgeted, bills, future }: ChartDay,
  format = formatLongDay,
): string {
  const parts = []
  if (!future) {
    const money = formatMoney(amount, { absolute: true })
    parts.push(
      isZero(amount) ? 'nothing spent' : `${money} ${isNegative(amount) ? 'came back' : 'spent'}`,
    )
    if (budgeted !== null && budgeted !== amount) {
      parts.push(`${formatMoney(budgeted, { absolute: true })} of it from budgets`)
    }
  }
  for (const bill of bills) {
    const money = formatMoney(bill.amount, { absolute: true })
    parts.push(
      `${bill.merchant} ${money} ${bill.overdue ? `was due ${formatDay(bill.expected_on)}` : 'due'}`,
    )
  }
  if (parts.length === 0) parts.push('nothing due')
  return `${format(date)}: ${parts.join(', ')}`
}

/**
 * The month's spending as one rising line under the budget limit, so the gap between them is
 * what's left. Without budgets it shows all spending. Each day is a link to its transactions,
 * and a ring on the baseline marks a bill that is still due.
 */
export function MonthChart({ daily, bills_due, today, available, left_to_spend }: ChartData) {
  const [selected, setSelected] = useState<string | null>(null)
  // Days are too narrow to tap exactly, so a finger picks a day and a larger link opens it.
  const [touching, setTouching] = useState(false)

  /** All the days are one Tab stop, and the arrow keys move between them. */
  function moveFocus(event: KeyboardEvent<HTMLElement>) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const day = (event.target as Element).closest('[data-day]')
    const next = step === 1 ? day?.nextElementSibling : day?.previousElementSibling
    if (step === 0 || !next) return
    event.preventDefault()
    next.querySelector('a')?.focus()
  }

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

  const days: ChartDay[] = daily.map(({ date, amount, budgeted }) => ({
    date,
    amount,
    budgeted,
    bills: bills_due.filter((bill) => bill.date === date),
    future: date > today,
  }))
  const totals: number[] = []
  for (const { date, amount, budgeted } of daily) {
    if (date <= today) totals.push((totals.at(-1) ?? 0) + toCents(budgeted ?? amount))
  }
  const limit = available !== null && toCents(available) > 0 ? available : null
  const over = left_to_spend !== null && isNegative(left_to_spend)
  const expected = daily.flatMap((day) => (day.expected === null ? [] : [toCents(day.expected)]))
  const highest = Math.max(1, limit ? toCents(limit) : 0, ...totals, ...expected) * 1.12
  const top = (total: number) => 100 - (Math.max(total, 0) / highest) * 100
  const middle = (index: number) => ((index + 0.5) / days.length) * 100
  const path = (points: number[]) =>
    points.map((total, index) => `L${middle(index)} ${top(total)}`).join('')
  const line = path(totals)

  const shown =
    days.find(({ date }) => date === selected) ??
    days.find(({ date }) => date === today) ??
    undefined
  const shownIndex = shown ? days.indexOf(shown) : -1
  const shownTotal = totals[shownIndex]

  return (
    <section aria-label="Spending by day">
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-6" aria-hidden>
          {limit && (
            <>
              <span
                className="absolute inset-x-0 border-t border-control"
                style={{ top: `${top(toCents(limit))}%` }}
              />
              <span
                className="figures absolute left-0 -translate-y-full pb-1 text-xs text-muted"
                style={{ top: `${top(toCents(limit))}%` }}
              >
                {formatMoney(limit)} budget
              </span>
            </>
          )}
          {expected.length > 0 && (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible text-muted"
            >
              <path
                d={path(expected).replace('L', 'M')}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="1 5"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          {totals.length > 0 && (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className={cn(
                'absolute inset-0 size-full overflow-visible',
                over ? 'text-over' : 'text-accent',
              )}
            >
              <defs>
                <linearGradient id="month-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="currentColor" stopOpacity="0.28" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <path d={`M0 100${line}V100Z`} fill="url(#month-fill)" />
              <path
                d={`M0 100${line}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          <span className="absolute inset-x-0 bottom-0 border-t border-control" />
          {shownTotal !== undefined && (
            <span
              className={cn(
                'absolute size-3 -translate-1/2 rounded-full ring-3 ring-canvas',
                over ? 'bg-over' : 'bg-accent',
              )}
              style={{ left: `${middle(shownIndex)}%`, top: `${top(shownTotal)}%` }}
            />
          )}
          {days.map(
            ({ date, bills }, index) =>
              bills.length > 0 && (
                <span
                  key={date}
                  className={cn(
                    'absolute bottom-0 size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-accent bg-canvas',
                    bills.some((bill) => bill.overdue) && 'border-warning',
                  )}
                  style={{ left: `${middle(index)}%` }}
                />
              ),
          )}
        </div>
        <ol
          className="relative flex h-52 sm:h-72 touch-pan-y items-stretch"
          onKeyDown={moveFocus}
          onPointerDown={selectUnderFinger}
          onPointerMove={selectUnderFinger}
          onPointerLeave={(event) => event.pointerType !== 'touch' && setSelected(null)}
          onClickCapture={(event) => {
            // Keyboard clicks have no detail, and still open the day.
            if (touching && event.detail > 0) event.preventDefault()
          }}
        >
          {days.map((day, index) => {
            const isToday = day.date === today
            return (
              <li key={day.date} data-day={day.date} className="min-w-0 flex-1">
                <Link
                  to="/activity"
                  draggable={false}
                  tabIndex={index === Math.max(shownIndex, 0) ? 0 : -1}
                  search={{ from: day.date, to: day.date }}
                  aria-label={describe(day)}
                  aria-current={isToday ? 'date' : undefined}
                  onPointerEnter={(event) => event.pointerType !== 'touch' && setSelected(day.date)}
                  onFocus={() => setSelected(day.date)}
                  onBlur={() => !touching && setSelected(null)}
                  className="flex h-full flex-col items-center justify-end outline-offset-0"
                >
                  <span
                    className={cn(
                      'figures h-4 text-[0.6875rem] leading-4 text-muted',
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
      </div>
      <div className="figures mt-3 flex flex-wrap items-center justify-between gap-x-6 text-sm text-muted">
        <p aria-hidden>
          {shown ? describe(shown, formatDay) : 'Choose a day to see its transactions'}
          {shownTotal !== undefined &&
            `, ${formatMoney(fromCents(shownTotal))} ${available === null ? 'so far' : 'used so far'}`}
        </p>
        {shown && (
          <Link
            to="/activity"
            search={{ from: shown.date, to: shown.date }}
            className="hidden h-11 items-center text-link pointer-coarse:flex"
          >
            See transactions on {formatDay(shown.date)}
          </Link>
        )}
        <div className="flex gap-5">
          {expected.length > 0 && (
            <p className="flex items-center gap-2">
              <span className="w-5 border-t-2 border-dotted border-muted" aria-hidden />
              Expected pace
            </p>
          )}
          {bills_due.length > 0 && (
            <p className="flex items-center gap-2">
              <span className="size-2.5 rounded-full border-2 border-accent" aria-hidden />
              Bill still due
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

/** Leaves out a date label that would collide with today's. */
function isNear(day: string, today: string): boolean {
  return Math.abs(Date.parse(day) - Date.parse(today)) < 2 * 86_400_000
}
