import { useState } from 'react'
import { CalendarBlank } from '@phosphor-icons/react'
import { Popover } from 'radix-ui'
import { Calendar } from '@/components/Calendar'
import { DropdownCaret } from '@/components/ui/dropdown'
import { PopoverContent } from '@/components/ui/popover'
import { cn } from '@/lib/cn'
import {
  addDays,
  addMonths,
  formatDay,
  formatFullDay,
  formatMonth,
  monthOf,
  monthRange,
} from '@/lib/dates'

interface Range {
  from?: string
  to?: string
}

interface DateRangePickerProps extends Range {
  today: string
  onChange: (range: Range) => void
  className?: string
}

function presets(today: string): { label: string; range: Range }[] {
  const month = monthOf(today)
  return [
    { label: 'All dates', range: {} },
    { label: 'This month', range: monthRange(month) },
    { label: 'Last month', range: monthRange(addMonths(month, -1)) },
    { label: 'Last 30 days', range: { from: addDays(today, -29), to: today } },
    { label: 'Last 90 days', range: { from: addDays(today, -89), to: today } },
    { label: 'This year', range: { from: `${today.slice(0, 4)}-01-01`, to: today } },
  ]
}

const same = (a: Range, b: Range) => a.from === b.from && a.to === b.to

function describe({ from, to }: Range, today: string): string {
  const preset = presets(today).find(({ range }) => same(range, { from, to }))
  if (preset) return preset.label
  if (!from || !to)
    return from ? `Since ${formatFullDay(from)}` : `Until ${formatFullDay(to ?? '')}`
  if (from === to) return formatFullDay(from)
  if (same(monthRange(monthOf(from)), { from, to })) return formatMonth(monthOf(from))
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${sameYear ? formatDay(from) : formatFullDay(from)} to ${formatFullDay(to)}`
}

export function DateRangePicker({ from, to, today, onChange, className }: DateRangePickerProps) {
  const [open, setOpen] = useState(false)
  const active = Boolean(from ?? to)
  const text = describe({ from, to }, today)

  function pick(range: Range) {
    setOpen(false)
    onChange(range)
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`Dates: ${text}`}
        className={cn(
          'group/dropdown flex h-9.5 items-center gap-2 rounded-md border bg-surface px-3 text-sm font-medium whitespace-nowrap transition-[background-color,border-color,scale] duration-150 hover:bg-raised active:bg-raised active:scale-[0.98] data-[state=open]:border-accent data-[state=open]:ring-3 data-[state=open]:ring-accent/20 pointer-coarse:h-11',
          active ? 'border-accent text-accent' : 'border-control',
          className,
        )}
      >
        <CalendarBlank className="size-4" aria-hidden />
        <span className="flex-1 truncate text-left">{text}</span>
        <DropdownCaret />
      </Popover.Trigger>
      <PopoverContent
        align="end"
        aria-label="Choose dates"
        className="flex max-sm:w-[min(22rem,calc(100vw-1.5rem))] max-sm:flex-col"
      >
        <div className="flex gap-0.5 border-line p-2 max-sm:grid max-sm:grid-cols-3 max-sm:border-b sm:w-36 sm:flex-col sm:border-r">
          {presets(today).map(({ label, range }) => {
            const chosen = same(range, { from, to })
            return (
              <button
                key={label}
                type="button"
                aria-pressed={chosen}
                onClick={() => pick(range)}
                className={cn(
                  'h-8 rounded-md px-2.5 text-left text-sm whitespace-nowrap transition-colors duration-100 pointer-coarse:h-11',
                  chosen
                    ? 'bg-accent-soft font-medium text-accent'
                    : 'hover:bg-raised active:bg-raised',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
        <div className="p-3 max-sm:mx-auto">
          <Calendar from={from} to={to} today={today} onPick={pick} />
        </div>
      </PopoverContent>
    </Popover.Root>
  )
}
