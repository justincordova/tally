import { Repeat, Split } from 'lucide-react'
import type { Transaction } from '@/api/types'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { cn } from '@/lib/cn'
import { categoryLabel, nameOf } from '@/lib/transactions'

/** One line in a transaction list. Selecting it opens the details. */
export function TransactionRow({
  transaction,
  onOpen,
}: {
  transaction: Transaction
  onOpen: () => void
}) {
  const label = categoryLabel(transaction)
  const flags = [
    transaction.pending && 'Pending',
    transaction.excluded && 'Excluded',
    !transaction.reviewed && 'Not reviewed',
  ].filter(Boolean)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid min-h-12 w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-line/40 md:grid-cols-[1rem_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_7.5rem]"
    >
      {transaction.splits.length > 0 ? (
        <Split className="size-4 text-muted" aria-hidden />
      ) : (
        <CategoryIcon icon={transaction.category?.icon ?? null} />
      )}
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span
            className={cn(
              'truncate font-medium',
              transaction.excluded && 'text-muted line-through',
            )}
          >
            {nameOf(transaction)}
          </span>
          {transaction.recurring_series_id !== null && (
            <Repeat className="size-3.5 shrink-0 text-muted" aria-label="Recurring" />
          )}
        </span>
        <span className="block truncate text-xs text-muted md:hidden">{label}</span>
        {flags.length > 0 && (
          <span className="block truncate text-xs text-muted">{flags.join(', ')}</span>
        )}
      </span>
      <span className="hidden truncate text-muted md:block">{label}</span>
      <span className="hidden truncate text-muted md:block">{transaction.account_name}</span>
      <Amount
        value={transaction.amount}
        currency={transaction.currency}
        className={cn('text-right font-medium', transaction.excluded && 'text-muted')}
      />
    </button>
  )
}
