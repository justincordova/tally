import { ArrowsSplit, Repeat } from '@phosphor-icons/react'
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
  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid w-full grid-cols-[1.375rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-3 py-2.5 text-left text-sm -outline-offset-2 transition-colors duration-100 hover:bg-raised/60 active:bg-raised md:grid-cols-[1.375rem_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_7.5rem]"
    >
      {transaction.splits.length > 0 ? (
        <ArrowsSplit weight="duotone" className="size-[1.375rem] text-muted" aria-hidden />
      ) : (
        <CategoryIcon icon={transaction.category?.icon ?? null} className="size-[1.375rem]" />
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
            <Repeat className="size-3.5 shrink-0 text-muted" role="img" aria-label="Recurring" />
          )}
          {transaction.pending && <Flag>Pending</Flag>}
          {transaction.excluded && <Flag>Excluded</Flag>}
          {!transaction.reviewed && (
            <span className="size-1.5 shrink-0 rounded-full bg-accent" title="Not reviewed">
              <span className="sr-only">Not reviewed</span>
            </span>
          )}
        </span>
        <span className="block truncate text-xs text-muted md:hidden">{label}</span>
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

function Flag({ children }: { children: string }) {
  return (
    <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[0.6875rem] leading-none font-medium text-muted">
      {children}
    </span>
  )
}
