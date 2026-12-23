import type { CategoryBudget } from '@/api/types'
import { cn } from '@/lib/cn'
import { formatMoney, isNegative } from '@/lib/money'

const FILL = { on_track: 'bg-accent', close: 'bg-warning', over: 'bg-over' }
const TEXT = { on_track: 'text-muted', close: 'text-warning', over: 'text-over' }

interface MeterProps {
  /** From 0 to 1. Anything outside is drawn at the nearest end. */
  share: number
  status?: keyof typeof FILL
  /** Where spending is expected to be by now, from 0 to 1. */
  expected?: number | null
  className?: string
}

/** Decorative: the text beside it carries the same information. */
export function Meter({ share, status = 'on_track', expected, className }: MeterProps) {
  const filled = Math.min(Math.max(share, 0), 1) * 100
  return (
    <div className={cn('relative h-1.5', className)} aria-hidden>
      <div className="h-full overflow-hidden rounded-full bg-raised">
        <div
          className={cn('bar-fill h-full rounded-full', FILL[status])}
          style={{ transform: `translateX(${filled - 100}%)` }}
        />
      </div>
      {expected != null && (
        <span
          className="absolute -inset-y-1 w-0.5 rounded-full bg-ink ring-2 ring-surface"
          style={{ left: `${Math.min(Math.max(expected, 0), 1) * 100}%` }}
        />
      )}
    </div>
  )
}

export function BudgetBar({ row }: { row: CategoryBudget }) {
  const available = Number(row.available)
  const share = available > 0 ? Number(row.net_spending) / available : 0
  return <Meter share={row.status === 'over' ? 1 : share} status={row.status ?? 'on_track'} />
}

export function BudgetStatus({ row, className }: { row: CategoryBudget; className?: string }) {
  if (row.left === null) return null
  const over = isNegative(row.left)
  return (
    <span className={cn('figures whitespace-nowrap', TEXT[row.status ?? 'on_track'], className)}>
      {formatMoney(row.left, { absolute: true })} {over ? 'over' : 'left'}
    </span>
  )
}
