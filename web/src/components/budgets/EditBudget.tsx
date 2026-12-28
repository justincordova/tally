import { useState, type FormEvent } from 'react'
import { useSetBudget, useSetRollover } from '@/api/queries'
import type { CategoryBudget } from '@/api/types'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { isUsual } from '@/lib/budgets'
import { addMonths, formatMonthName } from '@/lib/dates'
import { formatMoney, isNegative, isZero, parseAmount, toCents } from '@/lib/money'

interface EditBudgetProps {
  row: CategoryBudget
  month: string
  isLatest: boolean
  onClose: () => void
  /** Moves on to the next category without a budget. */
  onNext?: () => void
  onStop: () => void
}

export function EditBudget(props: EditBudgetProps) {
  const { row, onClose } = props
  return (
    <Dialog open onClose={onClose} title={`${row.name} budget`}>
      <BudgetForm key={row.category_id} {...props} />
    </Dialog>
  )
}

function BudgetForm(props: EditBudgetProps) {
  const { row, month, isLatest, onClose, onNext, onStop } = props
  const save = useSetBudget({ showsOwnError: true })
  const carryOver = useSetRollover()
  const saving = save.isPending || carryOver.isPending
  const [amount, setAmount] = useState(row.budget ?? '')
  const [onlyThisMonth, setOnlyThisMonth] = useState(
    // An amount that was for one month stays that way when it is corrected.
    row.budget !== null && row.next_budget !== row.budget,
  )
  const parsed = parseAmount(amount)
  const valid = parsed !== null && !isNegative(parsed)
  const { category_id, recent_average: average } = row
  const after = formatMonthName(addMonths(month, 1))
  const [rollover, setRollover] = useState(row.rollover)

  function submit(then: () => void) {
    if (!valid) return
    const once = onlyThisMonth && { only_this_month: true }
    const saveAmount = () =>
      save.mutate({ category_id, month, amount: parsed, ...once }, { onSuccess: then })
    if (rollover === row.rollover) saveAmount()
    else carryOver.mutate({ id: category_id, rollover }, { onSuccess: saveAmount })
  }

  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        submit(onClose)
      }}
      className="space-y-5"
    >
      <Field label="Amount">
        <MoneyInput placeholder="$0" autoFocus value={amount} onChange={setAmount} />
      </Field>
      {isUsual(average) && (
        <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-muted">
          You usually spend {formatMoney(average)} a month.
          {parsed !== null && toCents(parsed) === toCents(average) ? null : (
            <Button variant="outline" size="sm" onClick={() => setAmount(average)}>
              Use this
            </Button>
          )}
        </p>
      )}
      {row.budget !== null && (
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="block font-medium">Only for {formatMonthName(month)}</span>
            <span className="text-muted">
              {!onlyThisMonth
                ? `Applies from ${formatMonthName(month)} on.`
                : row.next_budget === null
                  ? `No budget from ${after}.`
                  : `Then ${formatMoney(row.next_budget)} from ${after}.`}
            </span>
          </span>
          <Switch checked={onlyThisMonth} onCheckedChange={setOnlyThisMonth} />
        </label>
      )}
      {isLatest && <CarryOver row={row} checked={rollover} onChange={setRollover} />}
      <FormError error={save.error ?? carryOver.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!valid} pending={saving}>
          Save budget
        </Button>
        {onNext && (
          <Button
            variant="outline"
            disabled={!valid}
            pending={saving}
            onClick={() => submit(onNext)}
          >
            Save and next
          </Button>
        )}
        {row.budget !== null && (
          <Button variant="ghost" pending={saving} onClick={onStop}>
            Stop budgeting
          </Button>
        )}
      </div>
    </form>
  )
}

interface CarryOverProps {
  row: CategoryBudget
  checked: boolean
  onChange: (checked: boolean) => void
}

function CarryOver({ row, checked, onChange }: CarryOverProps) {
  const dropped = !checked && row.rollover && row.carry !== null && !isZero(row.carry)
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <span>
        <span className="block font-medium">Carry over to the next month</span>
        {dropped && row.carry !== null ? (
          <span role="status" className="text-warning">
            Saving drops the {formatMoney(row.carry, { absolute: true })}{' '}
            {isNegative(row.carry) ? 'overspending' : 'left over'} from earlier months.
          </span>
        ) : (
          <span className="text-muted">
            Money left adds to next month's budget, and overspending reduces it.
          </span>
        )}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  )
}
