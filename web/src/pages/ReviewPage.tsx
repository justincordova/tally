import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CheckCircle } from '@phosphor-icons/react'
import { useMerchantRule } from '@/api/merchant-rule'
import {
  markInLists,
  transactionsQuery,
  transferPairsQuery,
  useReviewBefore,
  useReviewTransactions,
  useUndoReview,
  useUpdateTransaction,
} from '@/api/queries'
import { useSession } from '@/api/session'
import type { ReviewResult, Transaction } from '@/api/types'
import { Amount } from '@/components/Amount'
import { EditRule } from '@/components/categories/Rules'
import { CategoryPicker } from '@/components/CategoryPicker'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { TransactionDialog } from '@/components/TransactionDialog'
import { TransferPairs } from '@/components/TransferPairs'
import { Button } from '@/components/ui/button'
import { ConfirmButton } from '@/components/ui/confirm-button'
import { Kbd } from '@/components/ui/kbd'
import { cn } from '@/lib/cn'
import { formatDay, formatMonthName, monthOf } from '@/lib/dates'
import { measureRows, skipMotion, slideRows } from '@/lib/motion'
import { dismissNotice, showNotice, useNotice, type Notice } from '@/lib/notice'
import type { RuleDraft } from '@/lib/rules'
import { REVIEW_SHORTCUTS } from '@/lib/shortcuts'
import { categoryLabel, nameOf } from '@/lib/transactions'

/** How far each key moves through the list. */
const STEPS: Record<string, number> = { j: 1, arrowdown: 1, k: -1, arrowup: -1 }

export function ReviewPage() {
  const query = useInfiniteQuery(transactionsQuery({ reviewed: false }))
  const pairs = useQuery(transferPairsQuery)
  // Reviewing both halves means they aren't a transfer, so they wait in their own card instead.
  const paired = new Set(
    pairs.data?.flatMap(({ money_out, money_in }) => [money_out.id, money_in.id]),
  )
  return (
    <>
      <PageHeader title="Review" />
      <TransferPairs />
      <QueryState query={query}>
        {({ pages }) =>
          !pairs.isPending && (
            <Inbox
              transactions={pages.flatMap((page) => page.items).filter(({ id }) => !paired.has(id))}
              hasPairs={paired.size > 0}
              hasMore={query.hasNextPage}
              loadMore={() => void query.fetchNextPage()}
            />
          )
        }
      </QueryState>
    </>
  )
}

interface Review {
  ids: number[]
  /** Whether the server saved it. */
  saved: Promise<boolean>
  notice?: Notice
}

interface InboxProps {
  transactions: Transaction[]
  hasPairs: boolean
  hasMore: boolean
  loadMore: () => void
}

function Inbox({ transactions, hasPairs, hasMore, loadMore }: InboxProps) {
  const client = useQueryClient()
  const month = monthOf(useSession().today)
  const update = useUpdateTransaction()
  // Separate, so X still works while a category is being saved.
  const exclude = useUpdateTransaction()
  const rule = useMerchantRule()
  const review = useReviewTransactions()
  const reviewBefore = useReviewBefore()
  const notice = useNotice()
  const undoReview = useUndoReview()
  // Rows leave as soon as they are reviewed, without waiting for the list to reload.
  const [done, setDone] = useState<ReadonlySet<number>>(new Set())
  const [lastReviewed, setLastReviewed] = useState<Review | null>(null)
  const [activeId, setActiveId] = useState<number | null>(null)
  const [picking, setPicking] = useState<number | null>(null)
  const [open, setOpen] = useState<Transaction | null>(null)
  const [draft, setDraft] = useState<RuleDraft | null>(null)
  /** The notice offering to always use the category just chosen. */
  const [offer, setOffer] = useState<{ id: number; notice: Notice } | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const emptyInbox = useRef<HTMLDivElement>(null)
  const before = useRef(new Map<string, number>())
  const undone = useRef(new WeakSet<Review>())
  /** Reviewed rows that stay hidden only until the list reloads. */
  const settled = useRef(new Set<number>())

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

  // Shows where the rows below went when one leaves.
  useLayoutEffect(() => {
    slideRows(list.current, before.current)
  }, [done])

  // Keeps the keyboard working when a row leaves or the details close, without taking focus from anything else.
  useEffect(() => {
    if (document.activeElement !== document.body) return
    if (currentId === undefined) emptyInbox.current?.querySelector('button')?.focus()
    else focusRow(currentId)
  }, [currentId, open, done])

  // Coming here from the menu leaves focus on its link, where the shortcuts wouldn't work.
  const focusFirstRow = useEffectEvent(() => {
    if (document.activeElement?.closest('nav')) focusRow(currentId)
  })
  useEffect(() => focusFirstRow(), [])

  function bringBack(ids: number[]) {
    before.current = measureRows(list.current)
    setDone((hidden) => new Set([...hidden].filter((id) => !ids.includes(id))))
  }

  async function undo(latest: Review) {
    if (undone.current.has(latest)) return
    const { ids, saved, notice } = latest
    if (notice) dismissNotice(notice)
    undone.current.add(latest)
    setLastReviewed(null)
    markInLists(client, ids, false)
    bringBack(ids)
    // The review has to reach the server first, or it would overwrite the undo.
    if (await saved) undoReview.mutate(ids)
  }

  /** Stops hiding reviewed rows, so one that a sync sends back to the inbox is shown. */
  async function reload(ids: number[]) {
    for (const id of ids) settled.current.add(id)
    const reloading = [...settled.current]
    try {
      await client.invalidateQueries({ queryKey: ['transactions'] }, { throwOnError: true })
    } catch {
      // The list still has the old rows, so keep hiding them. The page shows its own error.
      return
    }
    bringBack(reloading.filter((id) => settled.current.delete(id)))
  }

  async function markReviewed(ids: number[]) {
    for (const id of ids) settled.current.delete(id)
    const last = rows.findIndex(({ id }) => id === ids.at(-1))
    setActiveId((rows[last + 1] ?? rows[last - 1])?.id ?? null)
    before.current = measureRows(list.current)
    setDone((hidden) => new Set([...hidden, ...ids]))
    // Each call is awaited on its own, because several can be in progress at once.
    // The shared error handler shows the message when one fails.
    const saved = review.mutateAsync(ids).then(
      () => true,
      () => false,
    )
    const latest: Review = { ids, saved }
    const previous = lastReviewed
    setLastReviewed(latest)
    if (!(await saved)) {
      // An undo in the meantime has already put these back.
      if (undone.current.has(latest)) return
      setLastReviewed((current) => (current === latest ? previous : current))
      bringBack(ids)
      return
    }
    // Undoing reloads the list itself.
    if (undone.current.has(latest)) return
    markInLists(client, ids, true)
    void reload(ids)
    latest.notice = {
      message: ids.length === 1 ? 'Marked as reviewed.' : `Marked ${ids.length} as reviewed.`,
      tone: 'info',
      action: { label: 'Undo', shortcut: 'U', run: () => void undo(latest) },
    }
    // The offer to always use its new category matters more, and U still takes the review back.
    const isOffered = offer?.id === ids[0] && ids.length === 1 && notice === offer?.notice
    if (!isOffered) showNotice(latest.notice)
  }

  function changeCategory(id: number, category_id: number | null) {
    update.mutate({ id, category_id }, { onSuccess: offerRule })
  }

  function offerRule(changed: Transaction) {
    const { category } = changed
    if (!category || !rule.ready || rule.isSaved(changed, category)) return
    const start = rule.draft(changed, category)
    const next: Notice = {
      message: `${nameOf(changed)} is now ${category.name}.`,
      tone: 'info',
      action: {
        label: 'Always do this',
        shortcut: 'A',
        run: () =>
          start
            ? setDraft(start)
            : rule.save(changed, category, ({ message }) => showNotice({ message, tone: 'error' })),
      },
    }
    setOffer({ id: changed.id, notice: next })
    showNotice(next)
  }

  function confirmBefore({ reviewed }: ReviewResult) {
    showNotice({
      message: `Marked ${reviewed} earlier ${reviewed === 1 ? 'transaction' : 'transactions'} as reviewed.`,
      tone: 'info',
    })
  }

  function onEmptyKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key.toLowerCase() === 'u' && lastReviewed) void undo(lastReviewed)
  }

  /** Moves to the next or previous row, and reports whether the key was one that moves. */
  function moveWith(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>) {
    if (event.metaKey || event.ctrlKey || event.altKey) return false
    const step = STEPS[event.key.toLowerCase()]
    if (step === undefined || !active) return false
    focusRow((rows[activeIndex + step] ?? active).id)
    return true
  }

  // Clicking empty space takes focus off the list. The movement keys bring it back.
  const onPageKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const focused = document.activeElement
    if (focused !== document.body && focused?.id !== 'content') return
    if (!event.defaultPrevented && moveWith(event)) event.preventDefault()
  })
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => onPageKeyDown(event)
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement
    // An open category menu sits elsewhere on the page and has its own keys.
    if (!active || !list.current?.contains(target)) return
    if (moveWith(event)) {
      event.preventDefault()
      return
    }
    // The rest only when a row itself has focus, so its buttons keep their own keys.
    if (!target.dataset.row || event.metaKey || event.ctrlKey || event.altKey) return
    switch (event.key.toLowerCase()) {
      case 'enter':
        // Holding the key down must not clear the inbox.
        if (!event.repeat) void markReviewed([active.id])
        break
      case 'c':
        skipMotion()
        if (canCategorize(active)) setPicking(active.id)
        else setOpen(active)
        break
      case 'a':
        if (!offer || notice !== offer.notice) return
        skipMotion()
        dismissNotice(offer.notice)
        offer.notice.action?.run()
        break
      case 'x':
        if (!event.repeat && !exclude.isPending) {
          exclude.mutate({ id: active.id, excluded: !active.excluded })
        }
        break
      case 'o':
        skipMotion()
        setOpen(active)
        break
      case 'u':
        if (lastReviewed) void undo(lastReviewed)
        break
      default:
        return
    }
    event.preventDefault()
  }

  const details = (
    <>
      <TransactionDialog transaction={open} onClose={() => setOpen(null)} onChange={setOpen} />
      {draft && <EditRule rule={null} draft={draft} onClose={() => setDraft(null)} />}
    </>
  )

  if (rows.length === 0) {
    if (hasPairs && !hasMore && !lastReviewed) return details
    const emptyTitle = hasMore
      ? 'This batch is done'
      : hasPairs
        ? 'Only the transfers above are left'
        : "You're all caught up"
    return (
      <>
        <div ref={emptyInbox} onKeyDown={onEmptyKeyDown}>
          <Empty icon={CheckCircle} title={emptyTitle}>
            {hasMore ? (
              <Button onClick={loadMore}>Show more</Button>
            ) : (
              !hasPairs && <p>New transactions will wait here until you check them.</p>
            )}
            {lastReviewed && (
              <Button variant="outline" onClick={() => void undo(lastReviewed)}>
                Undo last review
              </Button>
            )}
          </Empty>
        </div>
        {details}
      </>
    )
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <dl className="hidden flex-wrap gap-x-4 gap-y-1 text-sm text-muted md:flex">
          {REVIEW_SHORTCUTS.filter(({ hint }) => hint).map(({ key, hint }) => (
            <div key={key} className="flex items-center gap-1.5">
              <dt>
                <Kbd>{key}</Kbd>
              </dt>
              <dd>{hint}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2">
          {hasMore && (
            <ConfirmButton
              size="sm"
              label={`Mark everything before ${formatMonthName(month)} reviewed`}
              keepLabel="Not now"
              pending={reviewBefore.isPending}
              onConfirm={() => reviewBefore.mutate(`${month}-01`, { onSuccess: confirmBefore })}
            />
          )}
          {rows.length > 1 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void markReviewed(rows.map(({ id }) => id))}
            >
              Mark {hasMore ? 'these' : 'all'} {rows.length} reviewed
            </Button>
          )}
        </div>
      </div>
      <ul ref={list} aria-label="Transactions to review" onKeyDown={onKeyDown} className="rows">
        {rows.map((transaction) => (
          <li
            key={transaction.id}
            data-row={transaction.id}
            tabIndex={transaction.id === currentId ? 0 : -1}
            onFocus={() => setActiveId(transaction.id)}
            className={cn(
              'grid grid-cols-[minmax(0,1fr)_6.5rem] items-center gap-x-4 gap-y-1 bg-canvas rounded-md px-3 py-2 -outline-offset-2 md:grid-cols-[minmax(0,1fr)_13rem_7.5rem_2.5rem]',
              transaction.id === currentId && 'bg-raised',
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
                  'block truncate text-sm font-medium',
                  transaction.excluded && 'text-muted line-through',
                )}
              >
                {nameOf(transaction)}
              </span>
              <span className="block truncate text-xs text-muted">
                {formatDay(transaction.effective_date)}, {transaction.account_name}
                {transaction.pending && ', pending'}
                {transaction.excluded && ', excluded'}
              </span>
            </button>
            <Amount
              value={transaction.amount}
              currency={transaction.currency}
              className="pr-2 text-right text-sm font-medium md:order-1 md:pr-0"
            />
            {canCategorize(transaction) ? (
              <CategoryPicker
                quiet
                label={`Category for ${nameOf(transaction)}`}
                value={transaction.category?.id ?? null}
                current={transaction.category}
                open={picking === transaction.id}
                onOpenChange={(next) => setPicking(next ? transaction.id : null)}
                onChange={(category_id) => changeCategory(transaction.id, category_id)}
                onCloseFocus={() => focusRow(transaction.id)}
              />
            ) : (
              <span className="px-3 text-sm text-muted">{categoryLabel(transaction)}</span>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Mark ${nameOf(transaction)} reviewed`}
              className="justify-self-end text-accent hover:bg-accent-soft hover:text-accent md:order-2"
              onClick={() => void markReviewed([transaction.id])}
            >
              <Check />
            </Button>
          </li>
        ))}
      </ul>
      {details}
    </>
  )
}

const canCategorize = ({ on_loan, splits }: Transaction) => !on_loan && splits.length === 0
