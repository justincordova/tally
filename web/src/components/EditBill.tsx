import { useState, type FormEvent } from 'react'
import { useEditSeries } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Series } from '@/api/types'
import { BillFields } from '@/components/BillFields'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Select } from '@/components/ui/select'
import { readBill, type BillDraft } from '@/lib/bills'
import { CADENCE, CADENCES, nextDate } from '@/lib/cadence'

interface EditBillProps {
  series: Series
  onClose: () => void
  onDismiss: () => void
}

/** Corrects how often a bill comes, what it costs, or when it is due next. */
export function EditBill({ series, onClose, onDismiss }: EditBillProps) {
  const { today } = useSession()
  const save = useEditSeries()
  const [draft, setDraft] = useState<BillDraft>({
    cadence: series.cadence,
    amount: series.expected_amount.replace('-', ''),
    next: series.next_date,
  })
  const bill = readBill(draft)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (bill) save.mutate({ id: series.id, ...bill }, { onSuccess: onClose })
  }

  return (
    <Dialog open onClose={onClose} title={series.merchant}>
      <form onSubmit={submit} className="space-y-5">
        <Field label="Repeats">
          <Select
            value={draft.cadence}
            onChange={(cadence) => {
              const next =
                cadence === series.cadence
                  ? series.next_date
                  : nextDate(series.last_date, cadence, today)
              setDraft({ ...draft, cadence, next })
            }}
            options={CADENCES.map((value) => ({ value, label: CADENCE[value] }))}
          />
        </Field>
        <BillFields draft={draft} onChange={setDraft} />
        <FormError error={save.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!bill} pending={save.isPending}>
            Save bill
          </Button>
          <Button variant="ghost" pending={save.isPending} onClick={onDismiss}>
            Not recurring
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
