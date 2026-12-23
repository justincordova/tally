import { useState } from 'react'
import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import { Popover } from 'radix-ui'
import { MonthGrid } from '@/components/Calendar'
import { Button } from '@/components/ui/button'
import { PopoverContent } from '@/components/ui/popover'
import { addMonths, formatMonth } from '@/lib/dates'

interface MonthNavProps {
  month: string
  latest: string
  onChange: (month: string) => void
}

export function MonthNav({ month, latest, onChange }: MonthNavProps) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex h-9.5 items-center rounded-md border border-control bg-surface">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous month"
        onClick={() => onChange(addMonths(month, -1))}
      >
        <CaretLeft />
      </Button>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger className="h-full min-w-32 rounded-md px-2 text-sm font-medium transition-colors duration-150 hover:bg-raised">
          <span aria-live="polite">{formatMonth(month)}</span>
          <span className="sr-only">, choose another month</span>
        </Popover.Trigger>
        <PopoverContent aria-label="Choose a month" className="p-3">
          <MonthGrid
            value={month}
            latest={latest}
            onPick={(next) => {
              setOpen(false)
              onChange(next)
            }}
          />
        </PopoverContent>
      </Popover.Root>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next month"
        disabled={month >= latest}
        onClick={() => onChange(addMonths(month, 1))}
      >
        <CaretRight />
      </Button>
    </div>
  )
}
