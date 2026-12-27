import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMerchantRule } from '@/api/merchant-rule'
import { useSaveSplits, useUpdateTransaction } from '@/api/queries'
import type { Transaction } from '@/api/types'
import { Amount } from '@/components/Amount'
import { EditRule } from '@/components/categories/Rules'
import { CategoryPicker } from '@/components/CategoryPicker'
import { MoreOptions } from '@/components/MoreOptions'
import { SplitEditor } from '@/components/SplitEditor'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Textarea } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { formatFullDay } from '@/lib/dates'
import { showNotice } from '@/lib/notice'
import { steadyPart, type RuleDraft } from '@/lib/rules'
import { isNegative } from '@/lib/money'
import { nameOf } from '@/lib/transactions'

interface TransactionDialogProps {
  transaction: Transaction | null
  onClose: () => void
  /** Called instead when a link in the dialog leads elsewhere, if the page closes it anyway. */
  onLeave?: () => void
  /** Receives the saved version, so the open dialog stays current. */
  onChange: (transaction: Transaction) => void
}

export function TransactionDialog({
  transaction,
  onClose,
  onLeave = onClose,
  onChange,
}: TransactionDialogProps) {
  if (!transaction) return null
  return (
    <Dialog
      open
      side
      onClose={onClose}
      title={nameOf(transaction)}
      description={`${formatFullDay(transaction.effective_date)}, ${transaction.account_name}`}
    >
      <Details
        key={transaction.id}
        transaction={transaction}
        onChange={onChange}
        onLeave={onLeave}
        onClose={onClose}
      />
    </Dialog>
  )
}

function Details({
  transaction,
  onChange,
  onLeave,
  onClose,
}: {
  transaction: Transaction
  onChange: (transaction: Transaction) => void
  onLeave: () => void
  onClose: () => void
}) {
  const update = useUpdateTransaction()
  // Separate, because another edit would drop what this one does when it fails.
  const updateNotes = useUpdateTransaction()
  const restoreSplits = useSaveSplits({ showsOwnError: false })
  const [splitting, setSplitting] = useState(false)
  const { id, category, splits } = transaction
  // The end of a bank description often changes every time, so it would find only this one.
  const seller = transaction.merchant || steadyPart(transaction.description)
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
    updateNotes.mutate(
      { id, notes },
      { onSuccess: onChange, onError: () => (savedNotes.current = previous) },
    )
  }

  function finishSplit(saved: Transaction) {
    onChange(saved)
    setSplitting(false)
    if (saved.splits.length > 0) return
    const previous = splits.map(({ category, amount, note }) => ({
      category_id: category?.id ?? null,
      amount,
      note,
    }))
    showNotice({
      message: 'Split removed.',
      tone: 'info',
      action: {
        label: 'Undo',
        run: () => restoreSplits.mutate({ id, splits: previous }, { onSuccess: onChange }),
      },
    })
  }

  // Closing with Escape removes the text box before it can report losing focus.
  const saveOnClose = useEffectEvent(saveNotes)
  useEffect(() => () => saveOnClose(), [])

  if (splitting) {
    return (
      <SplitEditor
        transaction={transaction}
        onSaved={finishSplit}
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
        {transaction.description !== nameOf(transaction) && (
          <p className="mt-1 text-sm break-words text-muted">
            Bank description: {transaction.description}
          </p>
        )}
        <Link
          to="/activity"
          search={{ q: seller }}
          onClick={onLeave}
          className="mt-1 inline-block text-sm text-link pointer-coarse:py-3"
        >
          See all from {seller}
        </Link>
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
          {!category && !isNegative(transaction.amount) && (
            <p className="text-muted">
              Paid back or refunded? Choose the category you spent it in, and it lowers that
              spending.
            </p>
          )}
          <Button variant="outline" size="sm" onClick={() => setSplitting(true)}>
            Split between categories
          </Button>
        </section>
      )}

      <Field label="Notes">
        <Textarea
          defaultValue={transaction.notes}
          maxLength={2000}
          rows={2}
          onChange={(event) => {
            draftNotes.current = event.target.value
            if (updateNotes.isSuccess) updateNotes.reset()
          }}
          onBlur={saveNotes}
        />
      </Field>
      <p role="status" className="-mt-4 h-4 text-sm text-muted">
        {updateNotes.isSuccess && 'Saved'}
      </p>

      <div className="space-y-4">
        <EditSwitch
          field="excluded"
          label="Exclude from totals"
          hint="Leaves it out of budgets, cash flow, and bills."
          transaction={transaction}
          onChange={onChange}
        />
        <EditSwitch
          field="reviewed"
          label="Reviewed"
          transaction={transaction}
          onChange={onChange}
        />
      </div>

      <MoreOptions transaction={transaction} onChange={onChange} onClose={onClose} />
    </div>
  )
}

interface EditSwitchProps {
  field: 'excluded' | 'reviewed'
  label: string
  hint?: string
  transaction: Transaction
  onChange: (transaction: Transaction) => void
}

/** Moves as soon as it's pressed, and back if saving fails. */
function EditSwitch({ field, label, hint, transaction, onChange }: EditSwitchProps) {
  const update = useUpdateTransaction()
  const { id } = transaction
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <span>
        <span className="block font-medium">{label}</span>
        {hint && <span className="text-muted">{hint}</span>}
      </span>
      <Switch
        checked={(update.isPending ? update.variables[field] : null) ?? transaction[field]}
        onCheckedChange={(value) => update.mutate({ id, [field]: value }, { onSuccess: onChange })}
      />
    </label>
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
  const rule = useMerchantRule()
  const [drafting, setDrafting] = useState<RuleDraft | null>(null)
  const { category, category_source } = transaction
  if (category_source !== 'manual' || !category) {
    return category_source === 'rule' ? (
      <p className="text-muted">Set by one of your rules.</p>
    ) : null
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {rule.isSaved(transaction, category) ? (
          <p className="text-muted">A rule already uses {category.name} here.</p>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="h-auto min-h-8 py-1 text-left whitespace-normal"
            disabled={!rule.ready}
            onClick={() => {
              const draft = rule.draft(transaction, category)
              if (draft) setDrafting(draft)
              else rule.save(transaction, category)
            }}
          >
            Always use {category.name} for{' '}
            {transaction.merchant ? 'this merchant' : 'charges like this'}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => save({ category_id: null })}>
          Reset category
        </Button>
      </div>
      <FormError error={rule.error} />
      {drafting && <EditRule rule={null} draft={drafting} onClose={() => setDrafting(null)} />}
    </div>
  )
}
