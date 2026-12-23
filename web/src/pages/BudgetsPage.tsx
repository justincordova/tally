import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { budgetsQuery, useSetBudget, useSetRollover } from '@/api/queries'
import { useSession } from '@/api/session'
import type { BudgetMonth, CategoryBudget } from '@/api/types'
import { BudgetBar, BudgetStatus } from '@/components/BudgetBar'
import { CategoryIcon } from '@/components/CategoryIcon'
import { MoneyInput } from '@/components/MoneyInput'
import { MonthNav } from '@/components/MonthNav'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { addMonths, formatMonth, formatMonthName, monthOf, monthRange } from '@/lib/dates'
import { formatMoney, isNegative, isZero, parseAmount } from '@/lib/money'

const route = getRouteApi('/budgets')

export function BudgetsPage() {
  const latest = monthOf(useSession().today)
  const { month = latest } = route.useSearch()
  const navigate = route.useNavigate()
  const query = useQuery(budgetsQuery(month))
  return (
    <>
      <PageHeader title="Budgets">
        <MonthNav
          month={month}
          latest={latest}
          onChange={(next) => void navigate({ search: next === latest ? {} : { month: next } })}
        />
      </PageHeader>
      <QueryState query={query}>
        {(data) => <Budgets data={data} isLatest={month === latest} />}
      </QueryState>
    </>
  )
}

function Budgets({ data, isLatest }: { data: BudgetMonth; isLatest: boolean }) {
  const [editingId, setEditingId] = useState<number | null>(null)
  const budgeted = data.categories.filter(({ budget }) => budget !== null)
  const others = data.categories.filter(({ budget }) => budget === null)
  const editing = data.categories.find(({ category_id }) => category_id === editingId)
  const over = isNegative(data.left)

  return (
    <div className="space-y-10">
      {budgeted.length > 0 ? (
        <>
          <p className="text-lg">
            <span className="font-semibold">{formatMoney(data.net_spending)}</span> spent of{' '}
            {formatMoney(data.available)},{' '}
            <span className={over ? 'text-over' : undefined}>
              {formatMoney(data.left, { absolute: true })} {over ? 'over' : 'left'}
            </span>
          </p>
          <ul className="divide-y divide-line border-y border-line">
            {budgeted.map((row) => (
              <li key={row.category_id}>
                <BudgetRow
                  row={row}
                  month={data.month}
                  onEdit={() => setEditingId(row.category_id)}
                />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="max-w-prose text-muted">
          No budgets for {formatMonth(data.month)}. Pick a category below and choose how much you
          want to spend on it each month.
        </p>
      )}

      {others.length > 0 && (
        <section>
          <h2 className="mb-1 font-semibold">Without a budget</h2>
          <p className="mb-3 text-sm text-muted">
            {formatMoney(data.unbudgeted_spending)} spent, including anything uncategorized.
          </p>
          <ul className="grid gap-x-14 md:grid-cols-2">
            {others.map((row) => (
              <li
                key={row.category_id}
                className="flex items-center gap-3 border-b border-line py-2 text-sm"
              >
                <CategoryIcon icon={row.icon} />
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
                {!isZero(row.net_spending) && (
                  <span className="text-muted">{formatMoney(row.net_spending)}</span>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-accent"
                  aria-label={`Set a budget for ${row.name}`}
                  onClick={() => setEditingId(row.category_id)}
                >
                  Set budget
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && (
        <EditBudget
          row={editing}
          month={data.month}
          isLatest={isLatest}
          onClose={() => setEditingId(null)}
        />
      )}
    </div>
  )
}

interface BudgetRowProps {
  row: CategoryBudget
  month: string
  onEdit: () => void
}

function BudgetRow({ row, month, onEdit }: BudgetRowProps) {
  const carry = row.carry !== null && !isZero(row.carry) ? row.carry : null
  return (
    <button
      type="button"
      onClick={onEdit}
      className="block w-full space-y-2 rounded-md px-2 py-3 text-left hover:bg-line/40"
    >
      <span className="flex items-center gap-3">
        <CategoryIcon icon={row.icon} />
        <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
        <BudgetStatus row={row} className="font-medium" />
      </span>
      <BudgetBar row={row} />
      <span className="block text-sm text-muted">
        {formatMoney(row.net_spending)} of {formatMoney(row.available ?? '0')}
        {carry &&
          `, including ${formatMoney(carry, { absolute: true })} ${isNegative(carry) ? 'overspent' : 'left over'} from ${formatMonthName(addMonths(month, -1))}`}
      </span>
    </button>
  )
}

interface EditBudgetProps {
  row: CategoryBudget
  month: string
  isLatest: boolean
  onClose: () => void
}

function EditBudget({ row, month, isLatest, onClose }: EditBudgetProps) {
  const save = useSetBudget()
  const setRollover = useSetRollover()
  const [amount, setAmount] = useState(row.budget ?? '')
  const parsed = parseAmount(amount)
  const valid = parsed !== null && !isNegative(parsed)
  const { category_id } = row

  function submit(event: FormEvent) {
    event.preventDefault()
    if (valid) save.mutate({ category_id, month, amount: parsed }, { onSuccess: onClose })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${row.name} budget`}
      description={`Changes apply from ${formatMonth(month)} until the next month with its own amount.`}
    >
      <form onSubmit={submit} className="space-y-5">
        <Field label="Amount each month">
          <MoneyInput placeholder="$0" autoFocus value={amount} onChange={setAmount} />
        </Field>
        {row.budget !== null && isLatest && (
          <label className="flex items-center justify-between gap-4 text-sm">
            <span>
              <span className="block font-medium">Carry over to the next month</span>
              <span className="text-muted">
                Money left adds to next month's budget, and overspending reduces it.
              </span>
            </span>
            <Switch
              checked={row.rollover}
              disabled={setRollover.isPending}
              onCheckedChange={(rollover) => setRollover.mutate({ id: category_id, rollover })}
            />
          </label>
        )}
        <Link
          to="/activity"
          search={{ category: category_id, ...monthRange(month) }}
          className="block text-sm font-medium text-accent underline underline-offset-2"
        >
          See {row.name} transactions
        </Link>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!valid || save.isPending}>
            Save budget
          </Button>
          {row.budget !== null && (
            <Button
              variant="ghost"
              disabled={save.isPending}
              onClick={() =>
                save.mutate({ category_id, month, amount: null }, { onSuccess: onClose })
              }
            >
              Stop budgeting
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}
