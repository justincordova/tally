import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import {
  transactionsQuery,
  useReviewTransactions,
  useUndoReview,
  useUpdateTransaction,
} from '@/api/queries'
import type { Transaction } from '@/api/types'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { TransactionDialog } from '@/components/TransactionDialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { formatDay } from '@/lib/dates'
import { showNotice } from '@/lib/notice'
import { categoryLabel, nameOf } from '@/lib/transactions'

const SHORTCUTS = [
  ['J / K', 'Move'],
  ['Enter', 'Mark reviewed'],
  ['C', 'Change category'],
  ['X', 'Exclude'],
  ['O', 'Open details'],
  ['U', 'Undo'],
]

export function ReviewPage() {
  const query = useInfiniteQuery(transactionsQuery({ reviewed: false }))
  return (
    <>
      <PageHeader title="Review" />
      <QueryState query={query}>
        {({ pages }) => (
          <Inbox
            transactions={pages.flatMap((page) => page.items)}
            hasMore={query.hasNextPage}
            loadMore={() => void query.fetchNextPage()}
          />
        )}
      </QueryState>
    </>
  )
}

interface InboxProps {
  transactions: Transaction[]
  hasMore: boolean
  loadMore: () => void
}

function Inbox({ transactions, hasMore, loadMore }: InboxProps) {
  const update = useUpdateTransaction()
  const review = useReviewTransactions()
  const undoReview = useUndoReview()
  // Rows leave as soon as they are reviewed, without waiting for the list to reload.
  const [done, setDone] = useState<ReadonlySet<number>>(new Set())
  const [lastReviewed, setLastReviewed] = useState<number[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [picking, setPicking] = useState<number | null>(null)
  const [open, setOpen] = useState<Transaction | null>(null)
  const list = useRef<HTMLUListElement>(null)

  const rows = transactions.filter(({ id, reviewed }) => !reviewed && !done.has(id))
  const activeIndex = Math.max(
    rows.findIndex(({ id }) => id === activeId),
    0,
  )
  const active = rows[activeIndex]
  const currentId = active?.id

  function focusRow(id: number | undefined) {
    list.current?.querySelector<HTMLElement>(`[data-row="${id}"]`)?.focus()
  }

  // Keeps the keyboard working when a row leaves or the details close, without taking focus from anything else.
  useEffect(() => {
    if (document.activeElement === document.body) focusRow(currentId)
  }, [currentId, open])

  function bringBack(ids: number[]) {
    setDone((before) => new Set([...before].filter((id) => !ids.includes(id))))
  }

  function undo(ids: number[]) {
    setLastReviewed([])
    bringBack(ids)
    undoReview.mutate(ids)
  }

  async function markReviewed(ids: number[]) {
    const last = rows.findIndex(({ id }) => id === ids.at(-1))
    setActiveId((rows[last + 1] ?? rows[last - 1])?.id ?? null)
    setDone((before) => new Set([...before, ...ids]))
    setLastReviewed(ids)
    try {
      // Each call is awaited on its own, because several can be in progress at once.
      await review.mutateAsync(ids)
    } catch {
      // The shared error handler has already shown the message.
      bringBack(ids)
      return
    }
    showNotice({
      message: ids.length === 1 ? 'Marked as reviewed.' : `Marked ${ids.length} as reviewed.`,
      tone: 'info',
      action: { label: 'Undo', run: () => undo(ids) },
    })
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    // Only when a row itself has focus, so typing in a control never triggers a shortcut.
    if (!(event.target as HTMLElement).dataset.row || !active) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    switch (event.key.toLowerCase()) {
      case 'j':
      case 'arrowdown':
        focusRow(rows[activeIndex + 1]?.id)
        break
      case 'k':
      case 'arrowup':
        focusRow(rows[activeIndex - 1]?.id)
        break
      case 'enter':
        void markReviewed([active.id])
        break
      case 'c':
        if (canCategorize(active)) setPicking(active.id)
        else setOpen(active)
        break
      case 'x':
        update.mutate({ id: active.id, excluded: !active.excluded })
        break
      case 'o':
        setOpen(active)
        break
      case 'u':
        if (lastReviewed.length > 0) undo(lastReviewed)
        break
      default:
        return
    }
    event.preventDefault()
  }

  if (rows.length === 0) {
    return (
      <Empty title={hasMore ? 'This batch is done' : "You're all caught up"}>
        {hasMore ? (
          <Button onClick={loadMore}>Show more</Button>
        ) : (
          <p>New transactions will wait here until you check them.</p>
        )}
        {lastReviewed.length > 0 && (
          <Button variant="outline" onClick={() => undo(lastReviewed)}>
            Undo last review
          </Button>
        )}
      </Empty>
    )
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <dl className="hidden flex-wrap gap-x-4 gap-y-1 text-sm text-muted md:flex">
          {SHORTCUTS.map(([key, action]) => (
            <div key={key} className="flex gap-1.5">
              <dt>
                <kbd className="rounded border border-control px-1.5 font-sans text-xs text-ink">
                  {key}
                </kbd>
              </dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void markReviewed(rows.map(({ id }) => id))}
        >
          Mark all {rows.length} reviewed
        </Button>
      </div>
      <ul
        ref={list}
        aria-label="Transactions to review"
        onKeyDown={onKeyDown}
        className="divide-y divide-line border-y border-line"
      >
        {rows.map((transaction) => (
          <li
            key={transaction.id}
            data-row={transaction.id}
            tabIndex={transaction.id === currentId ? 0 : -1}
            onFocus={() => setActiveId(transaction.id)}
            className={cn(
              'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2 pr-1 pl-3 -outline-offset-2 md:grid-cols-[minmax(0,1fr)_13rem_7.5rem_2.5rem]',
              transaction.id === currentId && 'bg-surface',
            )}
          >
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setOpen(transaction)}
              className="min-w-0 py-1 text-left"
            >
              <span
                className={cn(
                  'block truncate font-medium',
                  transaction.excluded && 'text-muted line-through',
                )}
              >
                {nameOf(transaction)}
              </span>
              <span className="block truncate text-sm text-muted">
                {formatDay(transaction.effective_date)}, {transaction.account_name}
                {transaction.pending && ', pending'}
                {transaction.excluded && ', excluded'}
              </span>
            </button>
            <Amount
              value={transaction.amount}
              currency={transaction.currency}
              className="text-right font-medium md:order-1"
            />
            {canCategorize(transaction) ? (
              <CategoryPicker
                quiet
                label={`Category for ${nameOf(transaction)}`}
                value={transaction.category?.id ?? null}
                open={picking === transaction.id}
                onOpenChange={(next) => setPicking(next ? transaction.id : null)}
                onChange={(category_id) => update.mutate({ id: transaction.id, category_id })}
                onCloseFocus={() => focusRow(transaction.id)}
              />
            ) : (
              <span className="px-3 text-sm text-muted">{categoryLabel(transaction)}</span>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Mark ${nameOf(transaction)} reviewed`}
              className="justify-self-end text-accent md:order-2"
              onClick={() => void markReviewed([transaction.id])}
            >
              <Check />
            </Button>
          </li>
        ))}
      </ul>
      <TransactionDialog transaction={open} onClose={() => setOpen(null)} onChange={setOpen} />
    </>
  )
}

const canCategorize = ({ on_loan, splits }: Transaction) => !on_loan && splits.length === 0
