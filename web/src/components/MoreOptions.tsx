import { useEffect, useEffectEvent, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  recurringQuery,
  useDeleteTransaction,
  useDismissSeries,
  useSetRepeating,
  useStopRepeating,
  useUpdateTransaction,
} from '@/api/queries'
import { useSession } from '@/api/session'
import type { Series, Transaction } from '@/api/types'
import { useIsGone } from '@/api/use-is-gone'
import { BillFields } from '@/components/BillFields'
import { Disclosure } from '@/components/Disclosure'
import { Button } from '@/components/ui/button'
import { ConfirmButton } from '@/components/ui/confirm-button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { readBill, type BillDraft } from '@/lib/bills'
import { CADENCE, CADENCES, nextDate, type Cadence } from '@/lib/cadence'
import { formatFullDay, isDay } from '@/lib/dates'
import { isNegative } from '@/lib/money'
import { showNotice } from '@/lib/notice'

interface MoreOptionsProps {
  transaction: Transaction
  onChange: (transaction: Transaction) => void
  onClose: () => void
}

/** What is rarely needed, kept out of the way of the things that are. */
export function MoreOptions({ transaction, onChange, onClose }: MoreOptionsProps) {
  const canRepeat =
    isNegative(transaction.amount) &&
    !transaction.on_loan &&
    !transaction.excluded &&
    transaction.category?.kind !== 'transfer'
  return (
    <Disclosure title="More options" className="border-t border-line pt-1">
      <div className="space-y-5 pt-2">
        {canRepeat && <Repeats transaction={transaction} onChange={onChange} />}
        <CountsOn transaction={transaction} onChange={onChange} />
        {transaction.source === 'manual' && <Delete id={transaction.id} onClose={onClose} />}
      </div>
    </Disclosure>
  )
}

type Props = Pick<MoreOptionsProps, 'transaction' | 'onChange'>

/** Says how often a charge comes, for bills Tally hasn't found or got wrong. */
function Repeats({ transaction, onChange }: Props) {
  const { today } = useSession()
  const { data: all, error } = useQuery(recurringQuery)
  const set = useSetRepeating()
  const stop = useStopRepeating()
  const restore = useDismissSeries()
  const isGone = useIsGone()
  const series = all?.find(
    ({ id, dismissed }) => id === transaction.recurring_series_id && !dismissed,
  )
  const [draft, setDraft] = useState<BillDraft | null>(null)
  const bill = draft && readBill(draft)

  const edit = (cadence: Cadence) =>
    setDraft({
      cadence,
      amount: (series?.expected_amount ?? transaction.amount).replace('-', ''),
      next:
        series?.cadence === cadence
          ? series.next_date
          : nextDate(transaction.bank_date, cadence, today),
    })

  async function stopRepeating({ id, manual, merchant, ...old }: Series) {
    const undo = async () => {
      if (!manual) return restore.mutate({ id, dismissed: false })
      const { cadence, expected_amount: amount, next_date } = old
      const body = { transaction_id: transaction.id, cadence, amount, next_date }
      const saved = await set.mutateAsync(body).catch(() => null)
      if (saved && !isGone()) onChange(saved)
    }
    // A `mutate` callback would be dropped when the details close first.
    const saved = await stop
      .mutateAsync({ series: { id, manual, merchant, ...old }, transactionId: transaction.id })
      .catch(() => null)
    if (!saved) return
    if (!isGone()) onChange(saved)
    showNotice({
      message: `${merchant} no longer counts as a bill.`,
      tone: 'info',
      action: { label: 'Undo', run: () => void undo() },
    })
  }

  function choose(cadence: Cadence | '') {
    set.reset()
    if (cadence) {
      edit(cadence)
      return
    }
    setDraft(null)
    if (series) void stopRepeating(series)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!bill) return
    set.mutate(
      { transaction_id: transaction.id, ...bill },
      {
        onSuccess: (saved) => {
          setDraft(null)
          onChange(saved)
        },
      },
    )
  }

  if (!all) {
    return (
      <p className="text-sm text-muted">{error ? "Your bills didn't load." : 'Loading bills'}</p>
    )
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field
        label="Repeats"
        hint={series && !draft ? `Next on ${formatFullDay(series.next_date)}.` : undefined}
      >
        <Select<Cadence | ''>
          value={draft?.cadence ?? series?.cadence ?? ''}
          onChange={choose}
          options={[
            { value: '', label: "Doesn't repeat" },
            ...CADENCES.map((value) => ({ value, label: CADENCE[value] })),
          ]}
        />
      </Field>
      {series && !draft && (
        <Button variant="outline" size="sm" onClick={() => edit(series.cadence)}>
          Change amount or date
        </Button>
      )}
      {draft && (
        <>
          <BillFields draft={draft} onChange={setDraft} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!bill} pending={set.isPending}>
              Save bill
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </>
      )}
      <FormError error={set.error ?? stop.error} />
    </form>
  )
}

/** Moves a transaction to the month it belongs to, such as rent paid a day early. */
function CountsOn({ transaction, onChange }: Props) {
  const update = useUpdateTransaction()
  const { id, bank_date, counted_on } = transaction
  const shown = counted_on ?? bank_date
  const [day, setDay] = useState(shown)

  function save(counted_on: string | null) {
    update.mutate({ id, counted_on }, { onSuccess: onChange, onError: () => setDay(shown) })
  }

  function saveDay() {
    if (isDay(day) && day !== shown && !update.isPending) save(day === bank_date ? null : day)
  }
  // Closing with Escape removes the date box before it can report losing focus.
  const saveOnClose = useEffectEvent(saveDay)
  useEffect(() => () => saveOnClose(), [])

  return (
    <div className="space-y-2">
      <Field
        label="Counts on"
        hint={
          counted_on
            ? `The bank's date is ${formatFullDay(bank_date)}.`
            : 'Change it to count this in another month, such as rent paid a day early.'
        }
      >
        <Input
          type="date"
          value={day}
          onChange={(event) => setDay(event.target.value)}
          onBlur={() => (isDay(day) ? saveDay() : setDay(shown))}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        {counted_on && (
          <Button
            variant="outline"
            size="sm"
            pending={update.isPending}
            onClick={() => {
              setDay(bank_date)
              save(null)
            }}
          >
            Use the bank's date
          </Button>
        )}
        {update.isSuccess && (
          <p role="status" className="text-sm text-muted">
            Saved
          </p>
        )}
      </div>
    </div>
  )
}

function Delete({ id, onClose }: { id: number; onClose: () => void }) {
  const remove = useDeleteTransaction()
  return (
    <ConfirmButton
      size="sm"
      label="Delete transaction"
      keepLabel="Keep it"
      pending={remove.isPending}
      onConfirm={() => {
        // Closed first, because the details would look for a transaction that is gone.
        onClose()
        remove.mutate(id)
      }}
    />
  )
}
