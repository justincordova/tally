import { lazy, Suspense, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChartLine, CreditCard, HandCoins, Landmark, Wallet, type LucideIcon } from 'lucide-react'
import {
  accountsQuery,
  dashboardQuery,
  plaidItemsQuery,
  syncRunsQuery,
  useCreateAccount,
  useRemoveBank,
  useSync,
  useUpdateAccount,
} from '@/api/queries'
import { useSession } from '@/api/session'
import type { Account, AccountType, PlaidItem } from '@/api/types'
import { MoneyInput } from '@/components/MoneyInput'
import { Card } from '@/components/Card'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { RollingMoney } from '@/components/RollingMoney'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/cn'
import { formatFullDay, formatTime } from '@/lib/dates'
import { formatMoney, parseAmount } from '@/lib/money'

// The browse-only build must not contain any Plaid code.
// Written out in full here, so that the bundler can leave the unused branch out of the build.
const PlaidConnect =
  import.meta.env.VITE_STATIC_DEMO === 'true'
    ? () => null
    : lazy(() => import('@/components/PlaidConnect'))

const TYPES: Record<AccountType, string> = {
  depository: 'Checking or savings',
  credit: 'Credit card',
  loan: 'Loan',
  investment: 'Investment',
  other: 'Other',
}

const TYPE_ICONS: Record<AccountType, LucideIcon> = {
  depository: Landmark,
  credit: CreditCard,
  loan: HandCoins,
  investment: ChartLine,
  other: Wallet,
}

export function AccountsPage() {
  const { plaid_configured } = useSession()
  const accounts = useQuery(accountsQuery)
  const { data: dashboard } = useQuery(dashboardQuery())
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Account | null>(null)

  return (
    <>
      <PageHeader title="Accounts">
        <Button variant="outline" onClick={() => setAdding(true)}>
          Add a CSV account
        </Button>
        {plaid_configured && (
          <Suspense>
            <PlaidConnect />
          </Suspense>
        )}
      </PageHeader>
      <QueryState query={accounts}>
        {(rows) =>
          rows.length === 0 ? (
            <Empty icon={Landmark} title="No accounts yet">
              <p>
                {plaid_configured
                  ? 'Connect a bank to sync it every day, or add an account and import CSV files.'
                  : 'Add an account, then import CSV files from your bank. To sync banks automatically, add your Plaid keys to the .env file.'}
              </p>
            </Empty>
          ) : (
            <div className="space-y-8">
              {dashboard?.net_worth != null && (
                <Card index={0}>
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    <RollingMoney
                      amount={dashboard.net_worth}
                      className="text-[2.5rem] font-semibold tracking-[-0.03em]"
                    />
                    <span className="text-lg text-muted">net worth</span>
                  </p>
                </Card>
              )}
              <AccountGroups accounts={rows} onEdit={setEditing} />
            </div>
          )
        }
      </QueryState>
      <Banks />
      {adding && <AddAccount onClose={() => setAdding(false)} />}
      {editing && <EditAccount account={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function AccountGroups({
  accounts,
  onEdit,
}: {
  accounts: Account[]
  onEdit: (account: Account) => void
}) {
  const shown = accounts.filter(({ hidden, closed_at }) => !hidden && !closed_at)
  const groups = [
    { title: 'What you have', rows: shown.filter(({ is_liability }) => !is_liability) },
    { title: 'What you owe', rows: shown.filter(({ is_liability }) => is_liability) },
    {
      title: 'Hidden and closed',
      rows: accounts.filter(({ hidden, closed_at }) => hidden || closed_at),
    },
  ]
  return groups.map(
    ({ title, rows }) =>
      rows.length > 0 && (
        <section key={title}>
          <h2 className="mb-2 px-1 font-semibold tracking-tight">{title}</h2>
          <ul className="card divide-y divide-line overflow-hidden">
            {rows.map((account) => (
              <AccountRow key={account.id} account={account} onEdit={() => onEdit(account)} />
            ))}
          </ul>
        </section>
      ),
  )
}

function AccountRow({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const isCsv = account.plaid_item_id === null
  const Icon = TYPE_ICONS[account.type]
  const details = [
    account.institution_name,
    TYPES[account.type],
    account.mask && `ending ${account.mask}`,
    account.currency !== 'USD' && `${account.currency}, not in totals`,
    account.closed_at
      ? `closed ${formatFullDay(account.closed_at)}`
      : account.hidden && 'hidden from totals',
  ].filter(Boolean)
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-3.5 sm:flex sm:px-5">
      <span
        className="grid size-10 shrink-0 place-items-center rounded-lg bg-raised text-muted"
        aria-hidden
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        {account.hidden ? (
          <p className="truncate font-medium">{account.name}</p>
        ) : (
          <Link
            to="/activity"
            search={{ account: account.id }}
            className="block truncate font-medium underline-offset-2 hover:underline"
          >
            {account.name}
          </Link>
        )}
        <p className="text-sm text-muted">{details.join(', ')}</p>
      </div>
      <p className="figures font-medium max-sm:text-sm">
        {account.current_balance === null
          ? 'No balance yet'
          : formatMoney(account.current_balance, {}, account.currency)}
      </p>
      <div className="col-start-2 -ml-3 flex gap-1 sm:ml-0">
        {isCsv && !account.closed_at && (
          <Link
            to="/accounts/$accountId/import"
            params={{ accountId: String(account.id) }}
            className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-accent transition-colors duration-150 hover:bg-accent-soft"
            aria-label={`Import a CSV file into ${account.name}`}
          >
            Import CSV
          </Link>
        )}
        <Button variant="ghost" size="sm" aria-label={`Edit ${account.name}`} onClick={onEdit}>
          Edit
        </Button>
      </div>
    </li>
  )
}

function BalanceField({
  owed,
  value,
  onChange,
}: {
  owed: boolean
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Field
      label={owed ? 'Amount you owe now' : 'Current balance'}
      hint="CSV files don't include it, so update it here whenever you like."
    >
      <MoneyInput allowNegative placeholder="$0.00" required value={value} onChange={onChange} />
    </Field>
  )
}

function AddAccount({ onClose }: { onClose: () => void }) {
  const create = useCreateAccount()
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('depository')
  const [balance, setBalance] = useState('')
  const current_balance = parseAmount(balance)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (current_balance !== null) {
      create.mutate({ name, type, current_balance }, { onSuccess: onClose })
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add a CSV account"
      description="Use this for a bank you don't connect. You can import its files afterward."
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <Input
            required
            maxLength={100}
            placeholder="Everyday Checking"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Type">
          <Select value={type} onChange={(event) => setType(event.target.value as AccountType)}>
            {Object.entries(TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <BalanceField
          owed={type === 'credit' || type === 'loan'}
          value={balance}
          onChange={setBalance}
        />
        <FormError error={create.error} />
        <Button type="submit" disabled={current_balance === null || create.isPending}>
          Add account
        </Button>
      </form>
    </Dialog>
  )
}

function EditAccount({ account, onClose }: { account: Account; onClose: () => void }) {
  const update = useUpdateAccount()
  const isCsv = account.plaid_item_id === null
  const [name, setName] = useState(account.name)
  const [balance, setBalance] = useState(account.current_balance ?? '')
  const [hidden, setHidden] = useState(account.hidden)
  const current_balance = parseAmount(balance)

  function submit(event: FormEvent) {
    event.preventDefault()
    const edit = { id: account.id, name, hidden }
    const balanceChanged = isCsv && balance !== (account.current_balance ?? '')
    if (balanceChanged && current_balance === null) return
    update.mutate(
      balanceChanged && current_balance !== null ? { ...edit, current_balance } : edit,
      { onSuccess: onClose },
    )
  }

  return (
    <Dialog open onClose={onClose} title={`Edit ${account.name}`}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <Input
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {isCsv && !account.closed_at && (
          <BalanceField owed={account.is_liability} value={balance} onChange={setBalance} />
        )}
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="block font-medium">Hide from totals</span>
            <span className="text-muted">
              Hides its transactions and leaves it out of budgets, cash flow, and net worth.
            </span>
          </span>
          <Switch checked={hidden} onCheckedChange={setHidden} />
        </label>
        <FormError error={update.error} />
        <Button type="submit" disabled={update.isPending}>
          Save account
        </Button>
      </form>
    </Dialog>
  )
}

const ITEM_STATUS: Record<PlaidItem['status'], string> = {
  active: 'Connected',
  login_required: 'Needs you to log in again',
  error: "Couldn't update",
  removed: 'Removed',
}

function Banks() {
  const banks = useQuery(plaidItemsQuery)
  const { data } = banks
  const sync = useSync()
  const [removing, setRemoving] = useState<PlaidItem | null>(null)
  const items = data?.items ?? []
  return (
    <>
      {!data && banks.error && (
        <Section title="Connected banks">
          <QueryState query={banks}>{() => null}</QueryState>
        </Section>
      )}
      {items.length > 0 && (
        <Section
          title="Connected banks"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={sync.isPending}
              onClick={() => sync.mutate()}
            >
              {sync.isPending ? 'Syncing' : 'Sync now'}
            </Button>
          }
        >
          <ul className="card divide-y divide-line overflow-hidden">
            {items.map((item) => {
              const broken = item.status !== 'active'
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
                >
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate font-medium">{item.institution_name}</p>
                    <p className={cn('text-sm', broken ? 'text-warning' : 'text-muted')}>
                      {ITEM_STATUS[item.status]}
                      {item.last_synced_at
                        ? `, last updated ${formatTime(item.last_synced_at)}`
                        : ', not updated yet'}
                      {!item.history_complete && !broken && '. Older history is still arriving'}
                    </p>
                  </div>
                  {item.status === 'login_required' && (
                    <Suspense>
                      <PlaidConnect item={item} />
                    </Suspense>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${item.institution_name}`}
                    onClick={() => setRemoving(item)}
                  >
                    Remove
                  </Button>
                </li>
              )
            })}
          </ul>
          <p className="mt-3 text-sm text-muted">
            {data?.recorded_count} of {data?.limit} Plaid connections used. Removing a bank doesn't
            free its place.
          </p>
        </Section>
      )}
      <RecentRuns items={items} />
      {removing && <RemoveBank item={removing} onClose={() => setRemoving(null)} />}
    </>
  )
}

function RemoveBank({ item, onClose }: { item: PlaidItem; onClose: () => void }) {
  const remove = useRemoveBank()
  const run = (keep_history: boolean) =>
    remove.mutate({ id: item.id, keep_history }, { onSuccess: onClose })
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Remove ${item.institution_name}?`}
      description="Tally stops updating it and its accounts leave your net worth from today. This can't be undone, and the Plaid connection stays used up."
    >
      <div className="space-y-4">
        <FormError error={remove.error} />
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" disabled={remove.isPending} onClick={() => run(true)}>
            Remove and keep its history
          </Button>
          <Button variant="danger" disabled={remove.isPending} onClick={() => run(false)}>
            Remove and hide its history
          </Button>
        </div>
        <p className="text-sm text-muted">
          Hide the history if you plan to connect this bank again, so nothing counts twice.
        </p>
      </div>
    </Dialog>
  )
}

const RUN_KIND = { plaid: 'Bank sync', csv: 'CSV import', backup: 'Backup' }

function RecentRuns({ items }: { items: PlaidItem[] }) {
  const runs = useQuery(syncRunsQuery)
  const { data = [] } = runs
  if (!runs.data && runs.error) {
    return (
      <Section title="Recent activity">
        <QueryState query={runs}>{() => null}</QueryState>
      </Section>
    )
  }
  if (data.length === 0) return null
  const bankName = (id: number | null) =>
    items.find((item) => item.id === id)?.institution_name ?? null
  return (
    <Section title="Recent activity">
      <ul className="card divide-y divide-line overflow-hidden text-sm">
        {data.slice(0, 8).map((run) => (
          <li key={run.id} className="flex flex-wrap justify-between gap-x-6 gap-y-0.5 px-5 py-2.5">
            <span>{bankName(run.plaid_item_id) ?? RUN_KIND[run.kind]}</span>
            <span className={cn('flex-1', run.status === 'failed' ? 'text-over' : 'text-muted')}>
              {run.status === 'failed'
                ? `Failed. ${run.error ?? ''}`
                : run.status === 'running'
                  ? 'In progress'
                  : run.kind === 'backup'
                    ? 'Saved'
                    : `${run.added} added, ${run.modified} changed, ${run.removed} removed`}
            </span>
            <time dateTime={run.started_at} className="text-muted">
              {formatTime(run.started_at)}
            </time>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="mt-10">
      <div className="mb-3 flex min-h-8 items-center justify-between gap-4">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
