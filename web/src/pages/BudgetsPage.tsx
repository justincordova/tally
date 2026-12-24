import { useState, type FormEvent } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { budgetsQuery, useClearBudget, useSetBudget, useSetRollover } from '@/api/queries'
import { useSession } from '@/api/session'
import type { BudgetMonth, CategoryBudget } from '@/api/types'
import { BudgetBar, BudgetStatus } from '@/components/BudgetBar'
import { CategoryIcon } from '@/components/CategoryIcon'
import { Figure } from '@/components/Figure'
import { Meter } from '@/components/Meter'
import { MoneyInput } from '@/components/MoneyInput'
import { MonthNav } from '@/components/MonthNav'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { addMonths, formatMonth, formatMonthName, monthOf, monthRange } from '@/lib/dates'
import { readMonth } from '@/lib/filters'
import {
  formatMoney,
  fromCents,
  isNegative,
  isZero,
  parseAmount,
  sumMoney,
  toCents,
} from '@/lib/money'
import { showNotice } from '@/lib/notice'

const route = getRouteApi('/budgets')

export function BudgetsPage() {
  const latest = monthOf(useSession().today)
  const { month = latest } = readMonth(route.useSearch(), addMonths(latest, 1))
  const navigate = route.useNavigate()
  const query = useQuery({ ...budgetsQuery(month), placeholderData: keepPreviousData })
  return (
    <>
      <PageHeader title="Budgets">
        <MonthNav
          month={month}
          // Next month can be planned ahead.
          latest={addMonths(latest, 1)}
          onChange={(next) => void navigate({ search: next === latest ? {} : { month: next } })}
        />
      </PageHeader>
      <QueryState query={query}>
        {(data) => <Budgets key={data.month} data={data} isLatest={data.month === latest} />}
      </QueryState>
    </>
  )
}

const isUsual = (average: string | null): average is string =>
  average !== null && !isZero(average) && !isNegative(average)

/** Whether the budgets fit in a usual month's income. */
function IncomeCheck({ data }: { data: BudgetMonth }) {
  const { average_income: income, categories } = data
  if (!isUsual(income)) return null
  const total = sumMoney(categories.flatMap(({ budget }) => (budget === null ? [] : [budget])))
  const spare = fromCents(toCents(income) - toCents(total))
  return (
    <p className="figures mt-1 text-sm text-muted">
      Your budgets add up to {formatMoney(total)} a month,{' '}
      {isNegative(spare) ? (
        <span className="text-warning">
          {formatMoney(spare, { absolute: true })} more than you usually bring in
        </span>
      ) : (
        `${formatMoney(spare)} less than you usually bring in`
      )}
      .
    </p>
  )
}

function Budgets({ data, isLatest }: { data: BudgetMonth; isLatest: boolean }) {
  const { today } = useSession()
  const [editingId, setEditingId] = useState<number | null>(null)
  const change = useSetBudget()
  const clear = useClearBudget()
  const budgeted = data.categories.filter(({ budget }) => budget !== null)
  const others = data.categories.filter(({ budget }) => budget === null)
  const groups = [...new Set(others.map(({ group }) => group))]
  const inOrder = groups.flatMap((group) => others.filter((row) => row.group === group))
  const next = inOrder[inOrder.findIndex(({ category_id }) => category_id === editingId) + 1]
  const editing = data.categories.find(({ category_id }) => category_id === editingId)
  const isPlanned = data.month > monthOf(today)
  const over = isNegative(data.left)
  const used = Number(data.net_spending) / (Number(data.available) || 1)

  async function stop({ category_id, name, budget, set_this_month }: CategoryBudget) {
    const { month } = data
    setEditingId(null)
    try {
      await change.mutateAsync({ category_id, month, amount: null })
    } catch {
      return // The error is already on screen.
    }
    showNotice({
      message: `${name} has no budget from ${formatMonth(month)}.`,
      tone: 'info',
      action: {
        label: 'Undo',
        run: () =>
          set_this_month
            ? change.mutate({ category_id, month, amount: budget })
            : clear.mutate({ category_id, month }),
      },
    })
  }

  return (
    <div className="space-y-8">
      {budgeted.length > 0 ? (
        <>
          <Section>
            <Figure
              amount={data.left}
              absolute
              over={over}
              label={over ? 'over your budgets' : 'left in your budgets'}
            />
            <Meter
              className="mt-3 max-w-md"
              share={over ? 1 : used}
              status={over ? 'over' : used >= 0.9 ? 'close' : 'on_track'}
            />
            <p className="figures mt-3 text-sm text-muted">
              {formatMoney(data.net_spending)} spent of {formatMoney(data.available)}
            </p>
            {data.month >= monthOf(today) && <IncomeCheck data={data} />}
          </Section>
          <ul className="rows">
            {budgeted.map((row) => (
              <li key={row.category_id}>
                <BudgetRow
                  row={row}
                  month={data.month}
                  isPlanned={isPlanned}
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
        <Section title="Without a budget">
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
                        <span className="figures text-right text-muted">
                          {[
                            !isZero(row.net_spending) && formatMoney(row.net_spending),
                            isUsual(row.recent_average) &&
                              `usually ${formatMoney(row.recent_average)}`,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-accent hover:text-accent"
                          aria-label={`Set budget for ${row.name}`}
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
          isPlanned={isPlanned}
          onClose={() => setEditingId(null)}
          onNext={
            editing.budget === null && next ? () => setEditingId(next.category_id) : undefined
          }
          onStop={() => void stop(editing)}
        />
      )}
    </div>
  )
}

interface BudgetRowProps {
  row: CategoryBudget
  month: string
  /** The month before isn't over, so what it leaves can still change. */
  isPlanned: boolean
  onEdit: () => void
}

function BudgetRow({ row, month, isPlanned, onEdit }: BudgetRowProps) {
  const carry = row.carry !== null && !isZero(row.carry) ? row.carry : null
  return (
    <button
      type="button"
      onClick={onEdit}
      className="grid w-full grid-cols-[1.375rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 rounded-md px-3 py-4 text-left -outline-offset-2 transition-colors duration-100 hover:bg-raised active:bg-raised md:grid-cols-[1.375rem_minmax(0,1fr)_18rem_8rem]"
    >
      <CategoryIcon icon={row.icon} className="size-[1.375rem]" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{row.name}</span>
        <span className="figures block text-sm text-muted">
          {formatMoney(row.net_spending)} of {formatMoney(row.available ?? '0')}
          {carry &&
            `, ${isNegative(carry) ? 'after' : 'including'} ${formatMoney(carry, { absolute: true })} ${isNegative(carry) ? 'overspent in' : 'left over from'} ${formatMonthName(addMonths(month, -1))}${isPlanned ? ' so far' : ''}`}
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
  isPlanned: boolean
  onClose: () => void
  /** Moves on to the next category without a budget. */
  onNext?: () => void
  onStop: () => void
}

function EditBudget(props: EditBudgetProps) {
  const { row, month, onClose } = props
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${row.name} budget`}
      description={`Changes apply from ${formatMonth(month)} until the next month with its own amount.`}
    >
      <BudgetForm key={row.category_id} {...props} />
    </Dialog>
  )
}

function BudgetForm(props: EditBudgetProps) {
  const { row, month, isLatest, isPlanned, onClose, onNext, onStop } = props
  const save = useSetBudget({ showsOwnError: true })
  const [amount, setAmount] = useState(row.budget ?? '')
  const parsed = parseAmount(amount)
  const valid = parsed !== null && !isNegative(parsed)
  const { category_id, recent_average: average } = row

  // A month that hasn't started has nothing to show, so link to the ones that shaped it.
  const dates = isPlanned
    ? { from: `${addMonths(month, -3)}-01`, to: monthRange(addMonths(month, -1)).to }
    : monthRange(month)

  function submit(then: () => void) {
    if (valid) save.mutate({ category_id, month, amount: parsed }, { onSuccess: then })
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
      {isLatest && <CarryOver row={row} />}
      <Link
        to="/activity"
        search={{ category: category_id, ...dates }}
        className="block text-sm text-link"
      >
        See {isPlanned ? 'recent ' : ''}
        {row.name} transactions
      </Link>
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
