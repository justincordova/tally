import { useState, type FormEvent } from 'react'
import { useStartBudgets } from '@/api/queries'
import type { BudgetMonth } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { FormError } from '@/components/ui/field'
import { isUsual } from '@/lib/budgets'
import { formatMoney, fromCents, isNegative, parseAmount, sumMoney, toCents } from '@/lib/money'

const roundUp = (amount: string) => fromCents(Math.ceil(toCents(amount) / 100) * 100)

interface StartBudgetsProps {
  data: BudgetMonth
  onClose: () => void
}

/** Sets a budget for every category with usual spending, all at once. */
export function StartBudgets({ data, onClose }: StartBudgetsProps) {
  const rows = data.categories
    .filter(({ recent_average }) => isUsual(recent_average))
    .sort((a, b) => toCents(b.recent_average ?? '0') - toCents(a.recent_average ?? '0'))
  const save = useStartBudgets()
  const [amounts, setAmounts] = useState(
    () => new Map(rows.map((row) => [row.category_id, roundUp(row.recent_average ?? '0')])),
  )
  const filled = [...amounts].filter(([, amount]) => amount.trim() !== '')
  const budgets = filled.flatMap(([category_id, text]) => {
    const amount = parseAmount(text)
    return amount === null || isNegative(amount) ? [] : [{ category_id, amount }]
  })
  const valid = budgets.length > 0 && budgets.length === filled.length

  function submit(event: FormEvent) {
    event.preventDefault()
    if (valid) save.mutate({ month: data.month, budgets }, { onSuccess: onClose })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Start from what you usually spend"
      description="Change any amount, or clear it to leave that category without a budget."
    >
      <form onSubmit={submit} className="space-y-5">
        <ul className="space-y-2">
          {rows.map(({ category_id, name, icon }) => (
            <li key={category_id}>
              <label className="grid grid-cols-[1.375rem_minmax(0,1fr)_8rem] items-center gap-x-3 text-sm">
                <CategoryIcon icon={icon} className="size-[1.375rem]" />
                <span className="truncate font-medium">{name}</span>
                <span>
                  <MoneyInput
                    placeholder="No budget"
                    className="figures text-right"
                    value={amounts.get(category_id) ?? ''}
                    onChange={(value) => setAmounts(new Map(amounts).set(category_id, value))}
                  />
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="figures text-sm text-muted">
          {formatMoney(sumMoney(budgets.map(({ amount }) => amount)))} a month in total.
          {isUsual(data.average_income) &&
            ` You usually bring in ${formatMoney(data.average_income)}.`}
        </p>
        <FormError error={save.error} />
        <Button type="submit" disabled={!valid} pending={save.isPending}>
          {budgets.length === 1 ? 'Save 1 budget' : `Save ${budgets.length} budgets`}
        </Button>
      </form>
    </Dialog>
  )
}
