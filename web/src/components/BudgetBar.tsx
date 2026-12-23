import type { CategoryBudget } from '@/api/types'
import { TallyMeter } from '@/components/Tally'
import { cn } from '@/lib/cn'
import { formatMoney, isNegative } from '@/lib/money'

const TEXT = { on_track: 'text-muted', close: 'text-warning', over: 'text-over' }

export function BudgetBar({ row }: { row: CategoryBudget }) {
  const available = Number(row.available)
  const share = available > 0 ? Number(row.net_spending) / available : 0
  return <TallyMeter share={row.status === 'over' ? 1 : share} status={row.status ?? 'on_track'} />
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
