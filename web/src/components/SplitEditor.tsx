import { useId, useState, type FormEvent } from 'react'
import { Plus, X } from '@phosphor-icons/react'
import { useSaveSplits } from '@/api/queries'
import type { Transaction } from '@/api/types'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Button } from '@/components/ui/button'
import { FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { formatMoney, fromCents, isNegative, parseAmount, toCents } from '@/lib/money'

interface Part {
  key: number
  category_id: number | null
  amount: string
  note: string
}

interface SplitEditorProps {
  transaction: Transaction
  onSaved: (transaction: Transaction) => void
  onCancel: () => void
}

let nextKey = 0
const newPart = (part: Omit<Part, 'key'>): Part => ({ key: nextKey++, ...part })

const isValid = (amount: string) => {
  const parsed = parseAmount(amount)
  return amount === '' || (parsed !== null && !isNegative(parsed))
}

/** Amounts are typed without a sign. Every part takes the sign of the transaction. */
export function SplitEditor({ transaction, onSaved, onCancel }: SplitEditorProps) {
  const save = useSaveSplits()
  const statusId = useId()
  const total = Math.abs(toCents(transaction.amount))
  const [parts, setParts] = useState<Part[]>(() =>
    transaction.splits.length > 0
      ? transaction.splits.map(({ category, amount, note }) =>
          newPart({ category_id: category?.id ?? null, amount: amount.replace('-', ''), note }),
        )
      : [
          newPart({
            category_id: transaction.category?.id ?? null,
            amount: fromCents(total),
            note: '',
          }),
          newPart({ category_id: null, amount: '', note: '' }),
        ],
  )

  /** The first part takes whatever the others leave, until its own amount is typed. */
  const [follows, setFollows] = useState(transaction.splits.length === 0)
  /** The part whose amount is being typed, so it isn't called wrong halfway through. */
  const [typing, setTyping] = useState<number | null>(null)

  const cents = parts.map(({ amount }) => {
    const parsed = parseAmount(amount)
    return parsed === null ? 0 : toCents(parsed)
  })
  const unreadable = parts.findIndex(({ key, amount }) => key !== typing && !isValid(amount))
  const remaining = total - cents.reduce((sum, value) => sum + value, 0)
  const ready = remaining === 0 && cents.every((value) => value > 0)
  const money = (value: number) => formatMoney(fromCents(value), {}, transaction.currency)

  function update(next: Part[], following = follows) {
    const [first, ...others] = next
    if (!following || !first) return setParts(next)
    const taken = others.reduce((sum, { amount }) => sum + toCents(parseAmount(amount) ?? '0'), 0)
    setParts([{ ...first, amount: fromCents(Math.max(0, total - taken)) }, ...others])
  }

  function change(key: number, edit: Partial<Part>) {
    const typedFirst = edit.amount !== undefined && key === parts[0]?.key
    if (typedFirst) setFollows(false)
    update(
      parts.map((part) => (part.key === key ? { ...part, ...edit } : part)),
      follows && !typedFirst,
    )
  }

  function remove(key: number) {
    const removedFirst = key === parts[0]?.key
    if (removedFirst) setFollows(false)
    update(
      parts.filter((part) => part.key !== key),
      follows && !removedFirst,
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    const sign = isNegative(transaction.amount) ? '-' : ''
    const splits = parts.map(({ category_id, note }, index) => ({
      category_id,
      amount: `${sign}${fromCents(cents[index] ?? 0)}`,
      note,
    }))
    save.mutate({ id: transaction.id, splits }, { onSuccess: onSaved })
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm">Divide {money(total)} between categories.</p>
      <ul className="space-y-4">
        {parts.map((part, index) => (
          <li key={part.key} className="grid grid-cols-[minmax(0,1fr)_7rem_2.25rem] gap-2">
            <CategoryPicker
              label={`Category for part ${index + 1}`}
              value={part.category_id}
              clearLabel="Uncategorized"
              onChange={(category_id) => change(part.key, { category_id })}
            />
            <Input
              aria-label={`Amount for part ${index + 1}`}
              inputMode="decimal"
              className="figures text-right"
              value={part.amount}
              aria-invalid={part.key !== typing && !isValid(part.amount)}
              aria-describedby={statusId}
              onChange={(event) => {
                setTyping(part.key)
                change(part.key, { amount: event.target.value })
              }}
              onBlur={() => setTyping(null)}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove part ${index + 1}`}
              disabled={parts.length <= 2}
              onClick={() => remove(part.key)}
            >
              <X />
            </Button>
            <Input
              aria-label={`Note for part ${index + 1}`}
              placeholder="Note (optional)"
              className="col-span-2"
              value={part.note}
              onChange={(event) => change(part.key, { note: event.target.value })}
            />
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-3 text-sm">
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            setParts([
              ...parts,
              newPart({
                category_id: null,
                amount: remaining > 0 ? fromCents(remaining) : '',
                note: '',
              }),
            ])
          }
        >
          <Plus />
          Add part
        </Button>
        <p
          id={statusId}
          role="status"
          className={remaining < 0 || unreadable >= 0 ? 'text-over' : 'text-muted'}
        >
          {unreadable >= 0
            ? `Part ${unreadable + 1} needs an amount like 12.50`
            : remaining === 0
              ? 'Adds up'
              : remaining > 0
                ? `${money(remaining)} left to assign`
                : `${money(-remaining)} too much`}
        </p>
      </div>
      <FormError error={save.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!ready} pending={save.isPending}>
          Save split
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        {transaction.splits.length > 0 && (
          <Button
            variant="ghost"
            pending={save.isPending}
            onClick={() => save.mutate({ id: transaction.id, splits: [] }, { onSuccess: onSaved })}
          >
            Remove split
          </Button>
        )}
      </div>
    </form>
  )
}
