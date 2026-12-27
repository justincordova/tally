import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CaretDown, CaretLeft, CaretRight } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import {
  addDays,
  addMonths,
  formatLongDay,
  formatMonth,
  formatShortMonth,
  monthOf,
  monthRange,
  weekday,
} from '@/lib/dates'

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

interface HeadingProps {
  label: string
  unit: 'month' | 'year'
  onStep: (step: 1 | -1) => void
  nextDisabled?: boolean
  onOpen?: () => void
}

function Heading({ label, unit, onStep, nextDisabled, onOpen }: HeadingProps) {
  const step = (direction: 1 | -1, icon: ReactNode) => (
    <Button
      variant="ghost"
      size="icon"
      className="size-8"
      aria-disabled={(direction === 1 && nextDisabled) || undefined}
      aria-label={`${direction === 1 ? 'Next' : 'Previous'} ${unit}`}
      onClick={() => !(direction === 1 && nextDisabled) && onStep(direction)}
    >
      {icon}
    </Button>
  )
  return (
    <div className="mb-2 flex items-center justify-between">
      {step(-1, <CaretLeft />)}
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="flex h-8 items-center gap-1 pointer-coarse:h-11 rounded-md px-2 text-sm font-semibold hover:bg-raised active:bg-raised"
        >
          <span aria-live="polite">{label}</span>
          <CaretDown className="size-3.5 text-muted" aria-hidden />
          <span className="sr-only">, choose another month</span>
        </button>
      ) : (
        <span className="text-sm font-semibold" aria-live="polite">
          {label}
        </span>
      )}
      {step(1, <CaretRight />)}
    </div>
  )
}

interface MonthGridProps {
  value: string
  /** Later months can't be chosen. */
  latest?: string
  onPick: (month: string) => void
  /** Moves focus to the chosen month when the grid replaces something else. */
  takeFocus?: boolean
}

/** Twelve months of one year. */
export function MonthGrid({ value, latest, onPick, takeFocus = false }: MonthGridProps) {
  const chosenMonth = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (takeFocus) chosenMonth.current?.focus()
  }, [takeFocus])
  const [year, setYear] = useState(Number(value.slice(0, 4)))
  const lastYear = latest ? Number(latest.slice(0, 4)) : 2099
  return (
    <div className="w-60 pointer-coarse:w-[19rem]">
      <Heading
        label={String(year)}
        unit="year"
        nextDisabled={year >= lastYear}
        onStep={(step) => setYear(Math.max(year + step, 2000))}
      />
      <div key={year} className="grid animate-fade-in grid-cols-3 gap-1">
        {Array.from({ length: 12 }, (_, index) => {
          const month = `${year}-${String(index + 1).padStart(2, '0')}`
          const chosen = month === value
          return (
            <button
              key={month}
              ref={chosen ? chosenMonth : undefined}
              type="button"
              disabled={latest !== undefined && month > latest}
              aria-label={formatMonth(month)}
              aria-pressed={chosen}
              onClick={() => onPick(month)}
              className={cn(
                'h-10 rounded-md pointer-coarse:h-11 text-sm transition-colors duration-100 disabled:opacity-35',
                chosen
                  ? 'bg-accent font-medium text-on-accent'
                  : 'enabled:hover:bg-raised active:bg-raised',
              )}
            >
              {formatShortMonth(month)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

interface CalendarProps {
  from?: string
  to?: string
  today: string
  /** Receives both ends once the second day is chosen. */
  onPick: (range: { from: string; to: string }) => void
}

/** Choose a first and last day. The range follows the pointer or keyboard in between. */
export function Calendar({ from, to, today, onPick }: CalendarProps) {
  const [cursor, setCursor] = useState(to ?? from ?? today)
  const [start, setStart] = useState<string | null>(null)
  const [choosingMonth, setChoosingMonth] = useState(false)
  const grid = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)
  const month = monthOf(cursor)

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    grid.current?.querySelector<HTMLElement>(`[data-date="${cursor}"]`)?.focus()
  }, [cursor, choosingMonth])

  if (choosingMonth) {
    return (
      <MonthGrid
        value={month}
        takeFocus
        onPick={(next) => {
          moveFocus.current = true
          setCursor(`${next}-01`)
          setChoosingMonth(false)
        }}
      />
    )
  }

  const range = monthRange(month)
  const count = Number(range.to.slice(8))
  const days = Array.from({ length: count }, (_, index) => addDays(range.from, index))
  // A range that is open on one side runs past the edge of the month.
  const [first = '', last = '9999'] = start ? [start, cursor].sort() : [from, to]
  const hasRange = Boolean(start ?? from ?? to)

  function choose(day: string) {
    setCursor(day)
    if (start === null) {
      setStart(day)
      return
    }
    const [low = day, high = day] = [start, day].sort()
    setStart(null)
    onPick({ from: low, to: high })
  }

  function onKeyDown(event: KeyboardEvent) {
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday(cursor)),
      End: () => addDays(cursor, 6 - weekday(cursor)),
      PageUp: () => `${addMonths(month, -1)}-01`,
      PageDown: () => `${addMonths(month, 1)}-01`,
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    moveFocus.current = true
    setCursor(move())
  }

  return (
    <div className="w-60 pointer-coarse:w-[19rem]">
      <Heading
        label={formatMonth(month)}
        unit="month"
        onStep={(step) => setCursor(`${addMonths(month, step)}-01`)}
        onOpen={() => setChoosingMonth(true)}
      />
      <div className="grid grid-cols-7 text-center text-xs text-muted" aria-hidden>
        {WEEKDAYS.map((name) => (
          <span key={name} className="py-1.5">
            {name}
          </span>
        ))}
      </div>
      <div
        ref={grid}
        role="group"
        aria-label={`${formatMonth(month)}, ${start ? 'choose the last day' : 'choose the first day'}`}
        onKeyDown={onKeyDown}
        className="figures grid grid-cols-7 gap-y-0.5"
      >
        {days.map((day, index) => {
          const isFirst = day === first
          const isLast = day === last
          const inside = hasRange && day >= first && day <= last
          return (
            <div
              key={day}
              style={index === 0 ? { gridColumnStart: weekday(day) + 1 } : undefined}
              className={cn(
                inside && 'bg-accent-soft',
                (isFirst || weekday(day) === 0) && 'rounded-l-md',
                (isLast || weekday(day) === 6) && 'rounded-r-md',
              )}
            >
              <button
                type="button"
                data-date={day}
                tabIndex={day === cursor ? 0 : -1}
                aria-label={formatLongDay(day)}
                aria-pressed={inside}
                aria-current={day === today ? 'date' : undefined}
                onClick={() => choose(day)}
                onPointerEnter={() => start && setCursor(day)}
                className={cn(
                  'relative grid h-9 w-full pointer-coarse:h-11 place-items-center rounded-md text-sm transition-colors duration-100',
                  isFirst || isLast
                    ? 'bg-accent font-medium text-on-accent'
                    : 'hover:bg-raised active:bg-raised',
                  day > today && !inside && 'text-muted',
                )}
              >
                {Number(day.slice(8))}
                {day === today && (
                  <span className="absolute bottom-1 size-1 rounded-full bg-current" aria-hidden />
                )}
              </button>
            </div>
          )
        })}
      </div>
      <p role="status" className="mt-2 text-center text-xs text-muted">
        {start ? 'Now choose the last day' : 'Choose the first day'}
      </p>
    </div>
  )
}
