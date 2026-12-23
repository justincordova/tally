import type { CategoryBudget } from '@/api/types'
import { cn } from '@/lib/cn'
import { formatMoney, isNegative } from '@/lib/money'

const FILL = { on_track: 'bg-ink/70', close: 'bg-warning', over: 'bg-over' }
const TEXT = { on_track: 'text-muted', close: 'text-warning', over: 'text-over' }

/** Decorative: the text beside it carries the same information. */
export function BudgetBar({ row }: { row: CategoryBudget }) {
  const available = Number(row.available)
  const spent = Number(row.net_spending)
  const share = row.status === 'over' ? 1 : available > 0 ? spent / available : 0
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
      <div
        className={cn('h-full rounded-full', FILL[row.status ?? 'on_track'])}
        style={{ width: `${Math.min(Math.max(share, 0), 1) * 100}%` }}
      />
    </div>
  )
}

export function BudgetStatus({ row, className }: { row: CategoryBudget; className?: string }) {
  if (row.left === null) return null
  const over = isNegative(row.left)
  return (
    <span className={cn('whitespace-nowrap', TEXT[row.status ?? 'on_track'], className)}>
      {formatMoney(row.left, { absolute: true })} {over ? 'over' : 'left'}
    </span>
  )
}
