import { useState, type FormEvent } from 'react'
import { useSetBudget, useSetRollover } from '@/api/queries'
import type { CategoryBudget } from '@/api/types'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { isUsual } from '@/lib/budgets'
import { formatMonth, formatMonthName } from '@/lib/dates'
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
  const { row, month, onClose } = props
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${row.name} budget`}
      description={`Changes apply from ${formatMonth(month)} on.`}
    >
      <BudgetForm key={row.category_id} {...props} />
    </Dialog>
  )
}

function BudgetForm(props: EditBudgetProps) {
  const { row, month, isLatest, onClose, onNext, onStop } = props
  const save = useSetBudget({ showsOwnError: true })
  const [amount, setAmount] = useState(row.budget ?? '')
  const [onlyThisMonth, setOnlyThisMonth] = useState(
    // An amount that was for one month stays that way when it is corrected.
    row.budget !== null && row.next_budget !== row.budget,
  )
  const parsed = parseAmount(amount)
  const valid = parsed !== null && !isNegative(parsed)
  const { category_id, recent_average: average } = row

  function submit(then: () => void) {
    if (!valid) return
    const once = onlyThisMonth && { only_this_month: true }
    save.mutate({ category_id, month, amount: parsed, ...once }, { onSuccess: then })
  }

  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        submit(onClose)
      }}
      className="space-y-5"
    >
      <Field label="Amount each month">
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
              {row.next_budget === null
                ? 'No budget the month after.'
                : `Go back to ${formatMoney(row.next_budget)} the month after.`}
            </span>
          </span>
          <Switch checked={onlyThisMonth} onCheckedChange={setOnlyThisMonth} />
        </label>
      )}
      {isLatest && <CarryOver row={row} />}
      <FormError error={save.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!valid} pending={save.isPending}>
          Save budget
        </Button>
        {onNext && (
          <Button
            variant="outline"
            disabled={!valid}
            pending={save.isPending}
            onClick={() => submit(onNext)}
          >
            Save and next
          </Button>
        )}
        {row.budget !== null && (
          <Button variant="ghost" pending={save.isPending} onClick={onStop}>
            Stop budgeting
          </Button>
        )}
      </div>
    </form>
  )
}

function CarryOver({ row }: { row: CategoryBudget }) {
  const save = useSetRollover()
  const [asking, setAsking] = useState(false)
  const carry = row.carry !== null && !isZero(row.carry) ? row.carry : null
  const set = (rollover: boolean) => save.mutate({ id: row.category_id, rollover })
  return (
    <div className="space-y-3 text-sm">
      <label className="flex items-center justify-between gap-4">
        <span>
          <span className="block font-medium">Carry over to the next month</span>
          <span className="text-muted">
            Money left adds to next month's budget, and overspending reduces it.
          </span>
        </span>
        <Switch
          checked={save.isPending ? save.variables.rollover : row.rollover}
          onCheckedChange={(rollover) => (!rollover && carry ? setAsking(true) : set(rollover))}
        />
      </label>
      {asking && carry && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2">
          <p>
            This drops the {formatMoney(carry, { absolute: true })}{' '}
            {isNegative(carry) ? 'overspending' : 'left over'} from earlier months.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setAsking(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setAsking(false)
                set(false)
              }}
            >
              Turn off
            </Button>
          </div>
        </div>
      )}
      <FormError error={save.error} />
    </div>
  )
}
