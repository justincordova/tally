import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { rulesQuery, useSaveRule, useUpdateTransaction } from '@/api/queries'
import type { Transaction } from '@/api/types'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
import { SplitEditor } from '@/components/SplitEditor'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { formatFullDay } from '@/lib/dates'
import { showNotice } from '@/lib/notice'
import { nameOf } from '@/lib/transactions'

interface TransactionDialogProps {
  transaction: Transaction | null
  onClose: () => void
  /** Receives the saved version, so the open dialog stays current. */
  onChange: (transaction: Transaction) => void
}

export function TransactionDialog({ transaction, onClose, onChange }: TransactionDialogProps) {
  if (!transaction) return null
  return (
    <Dialog
      open
      side
      onClose={onClose}
      title={nameOf(transaction)}
      description={`${formatFullDay(transaction.effective_date)}, ${transaction.account_name}`}
    >
      <Details key={transaction.id} transaction={transaction} onChange={onChange} />
    </Dialog>
  )
}

function Details({
  transaction,
  onChange,
}: {
  transaction: Transaction
  onChange: (transaction: Transaction) => void
}) {
  const update = useUpdateTransaction()
  const [splitting, setSplitting] = useState(false)
  const { id, category, splits } = transaction
  const draftNotes = useRef(transaction.notes)
  const savedNotes = useRef(transaction.notes)

  function save(edit: Omit<Parameters<typeof update.mutate>[0], 'id'>) {
    update.mutate({ id, ...edit }, { onSuccess: onChange })
  }

  function saveNotes() {
    const notes = draftNotes.current.trim()
    const previous = savedNotes.current
    if (notes === previous) return
    savedNotes.current = notes
    update.mutate(
      { id, notes },
      { onSuccess: onChange, onError: () => (savedNotes.current = previous) },
    )
  }

  // Closing with Escape removes the text box before it can report losing focus.
  const saveOnClose = useEffectEvent(saveNotes)
  useEffect(() => () => saveOnClose(), [])

  if (splitting) {
    return (
      <SplitEditor
        transaction={transaction}
        onSaved={(saved) => {
          onChange(saved)
          setSplitting(false)
        }}
        onCancel={() => setSplitting(false)}
      />
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <Amount
          value={transaction.amount}
          currency={transaction.currency}
          className="text-3xl font-semibold tracking-tight"
        />
        <p className="mt-1 text-sm break-words text-muted">
          Bank description: {transaction.description}
        </p>
        {transaction.pending && (
          <p className="mt-1 text-sm text-muted">
            Pending. Your edits carry over if the bank links it to the final charge.
          </p>
        )}
      </div>

      {transaction.on_loan ? (
        <p className="text-sm text-muted">
          Activity on a loan account always counts as a transfer, because the payment is already
          counted on the account that paid it.
        </p>
      ) : splits.length > 0 ? (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Split</h3>
          <ul className="divide-y divide-line text-sm">
            {splits.map((split) => (
              <li key={split.id} className="flex justify-between gap-4 py-2">
                <span className="min-w-0 break-words">
                  {split.category?.name ?? 'Uncategorized'}
                  {split.note && <span className="text-muted"> ({split.note})</span>}
                </span>
                <Amount value={split.amount} currency={transaction.currency} />
              </li>
            ))}
          </ul>
          <Button variant="outline" size="sm" onClick={() => setSplitting(true)}>
            Edit split
          </Button>
        </section>
      ) : (
        <section className="space-y-2 text-sm">
          <h3 className="font-medium">Category</h3>
          <CategoryPicker
            label="Category"
            value={category?.id ?? null}
            current={category}
            onChange={(category_id) => save({ category_id })}
          />
          <CategoryActions transaction={transaction} save={save} />
          <Button variant="outline" size="sm" onClick={() => setSplitting(true)}>
            Split between categories
          </Button>
        </section>
      )}

      <Field label="Notes">
        <textarea
          defaultValue={transaction.notes}
          maxLength={2000}
          rows={2}
          onChange={(event) => (draftNotes.current = event.target.value)}
          onBlur={saveNotes}
          className="block w-full rounded-md border border-field bg-surface px-3 py-2 text-base sm:text-sm"
        />
      </Field>

      <div className="space-y-4">
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="block font-medium">Exclude from totals</span>
            <span className="text-muted">Leaves it out of budgets, cash flow, and bills.</span>
          </span>
          <Switch
            checked={transaction.excluded}
            onCheckedChange={(excluded) => save({ excluded })}
          />
        </label>
        <label className="flex items-center justify-between gap-4 text-sm font-medium">
          Reviewed
          <Switch
            checked={transaction.reviewed}
            onCheckedChange={(reviewed) => save({ reviewed })}
          />
        </label>
      </div>
    </div>
  )
}

/** Offers to undo a manual category, or to use it for every charge from this merchant. */
function CategoryActions({
  transaction,
  save,
}: {
  transaction: Transaction
  save: (edit: { category_id: null }) => void
}) {
  const saveRule = useSaveRule()
  const { data: rules } = useQuery(rulesQuery)
  const { category, category_source, merchant, description } = transaction
  if (category_source !== 'manual' || !category) {
    return category_source === 'rule' ? (
      <p className="text-muted">Set by one of your rules.</p>
    ) : null
  }
  const text = merchant || description
  const pattern = {
    field: merchant ? ('merchant' as const) : ('description' as const),
    // Rules hold up to 100 characters, so longer text is matched by its beginning.
    match: text.length > 100 ? ('contains' as const) : ('equals' as const),
    value: text.slice(0, 100).trim(),
  }
  const existing = rules?.find(
    (rule) =>
      rule.field === pattern.field &&
      rule.match === pattern.match &&
      rule.value.toLowerCase() === pattern.value.toLowerCase(),
  )
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {existing?.category_id === category.id ? (
          <p className="text-muted">A rule always uses {category.name} for this merchant.</p>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="h-auto min-h-8 py-1 text-left whitespace-normal"
            disabled={saveRule.isPending || !rules}
            onClick={() =>
              saveRule.mutate(
                { ...pattern, id: existing?.id, category_id: category.id },
                {
                  onSuccess: () =>
                    showNotice({
                      message: `${nameOf(transaction)} will always be ${category.name}.`,
                      tone: 'info',
                    }),
                },
              )
            }
          >
            Always use {category.name} for this merchant
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => save({ category_id: null })}>
          Reset category
        </Button>
      </div>
      <FormError error={saveRule.error} />
    </div>
  )
}
