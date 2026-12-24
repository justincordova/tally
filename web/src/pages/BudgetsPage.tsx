import { useState, type CSSProperties, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { budgetsQuery, useSetBudget, useSetRollover } from '@/api/queries'
import { useSession } from '@/api/session'
import type { BudgetMonth, CategoryBudget } from '@/api/types'
import { BudgetBar, BudgetStatus } from '@/components/BudgetBar'
import { Section } from '@/components/Section'
import { CategoryIcon } from '@/components/CategoryIcon'
import { MoneyInput } from '@/components/MoneyInput'
import { MonthNav } from '@/components/MonthNav'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { RollingMoney } from '@/components/RollingMoney'
import { Meter } from '@/components/Meter'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/cn'
import { addMonths, formatMonth, formatMonthName, monthOf, monthRange } from '@/lib/dates'
import { formatMoney, isNegative, isZero, parseAmount, toCents } from '@/lib/money'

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
  const groups = [...new Set(others.map(({ group }) => group))]
  const editing = data.categories.find(({ category_id }) => category_id === editingId)
  const over = isNegative(data.left)
  const used = Number(data.net_spending) / (Number(data.available) || 1)

  return (
    <div className="space-y-8">
      {budgeted.length > 0 ? (
        <>
          <Section index={0}>
            <p className="flex flex-wrap items-baseline gap-x-3">
              <RollingMoney
                amount={data.left}
                absolute
                className={cn(
                  'font-display text-[2.75rem] font-semibold tracking-[-0.03em]',
                  over && 'text-over',
                )}
              />
              <span className="text-lg text-muted">
                {over ? 'over your budgets' : 'left in your budgets'}
              </span>
            </p>
            <Meter
              className="mt-3 max-w-md"
              share={over ? 1 : used}
              status={over ? 'over' : used >= 0.9 ? 'close' : 'on_track'}
            />
            <p className="figures mt-3 text-sm text-muted">
              {formatMoney(data.net_spending)} spent of {formatMoney(data.available)}
            </p>
          </Section>
          <ul className="rows stagger" style={{ '--index': 1 } as CSSProperties}>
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
        <Section title="Without a budget" index={2}>
          <p className="mb-3 text-sm text-muted">
            {formatMoney(data.unbudgeted_spending)} spent, including anything uncategorized.
          </p>
          <div className="gap-x-10 md:columns-2">
            {groups.map((group) => (
              <section key={group} className="mb-7 break-inside-avoid">
                <h3 className="pb-1.5 text-sm font-semibold">{group}</h3>
                <ul>
                  {others
                    .filter((row) => row.group === group)
                    .map((row) => (
                      <li
                        key={row.category_id}
                        className="flex items-center gap-3 border-t border-line py-2 text-sm"
                      >
                        <CategoryIcon icon={row.icon} className="size-[1.375rem]" />
                        <span className="min-w-0 flex-1 truncate">{row.name}</span>
                        {!isZero(row.net_spending) && (
                          <span className="figures text-muted">
                            {formatMoney(row.net_spending)}
                          </span>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-accent hover:text-accent"
                          aria-label={`Set a budget for ${row.name}`}
                          onClick={() => setEditingId(row.category_id)}
                        >
                          Set budget
                        </Button>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </div>
        </Section>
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
      className="grid w-full grid-cols-[1.375rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 rounded-md px-3 py-4 text-left -outline-offset-2 transition-colors duration-100 hover:bg-raised md:grid-cols-[1.375rem_minmax(0,1fr)_18rem_8rem]"
    >
      <CategoryIcon icon={row.icon} className="size-[1.375rem]" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{row.name}</span>
        <span className="figures block text-sm text-muted">
          {formatMoney(row.net_spending)} of {formatMoney(row.available ?? '0')}
          {carry &&
            `, including ${formatMoney(carry, { absolute: true })} ${isNegative(carry) ? 'overspent' : 'left over'} from ${formatMonthName(addMonths(month, -1))}`}
        </span>
      </span>
      <BudgetStatus row={row} className="text-right font-medium md:order-1" />
      <span className="col-start-2 -col-end-1 md:col-auto">
        <BudgetBar row={row} />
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
  const { category_id, recent_average: average } = row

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
        {average !== null && !isZero(average) && !isNegative(average) && (
          <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-muted">
            You usually spend {formatMoney(average)} a month.
            {parsed !== null && toCents(parsed) === toCents(average) ? null : (
              <Button variant="outline" size="sm" onClick={() => setAmount(average)}>
                Use this
              </Button>
            )}
          </p>
        )}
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
              onCheckedChange={(rollover) =>
                !setRollover.isPending && setRollover.mutate({ id: category_id, rollover })
              }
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
