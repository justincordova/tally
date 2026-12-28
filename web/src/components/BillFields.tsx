import { MoneyInput } from '@/components/MoneyInput'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { BillDraft } from '@/lib/bills'

interface BillFieldsProps {
  draft: BillDraft
  onChange: (draft: BillDraft) => void
}

export function BillFields({ draft, onChange }: BillFieldsProps) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Amount">
        <MoneyInput
          required
          value={draft.amount}
          onChange={(amount) => onChange({ ...draft, amount })}
        />
      </Field>
      <Field label="Next due">
        <Input
          type="date"
          required
          value={draft.next}
          onChange={(event) => onChange({ ...draft, next: event.target.value })}
        />
      </Field>
    </div>
  )
}
