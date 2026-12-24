import { Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Bank,
  ChartLine,
  CreditCard,
  HandCoins,
  Wallet,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react'
import { accountsQuery, dashboardQuery } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Account, AccountType } from '@/api/types'
import { AddAccount, EditAccount } from '@/components/accounts/AccountDialogs'
import { Banks } from '@/components/accounts/Banks'
import { PlaidConnect } from '@/components/accounts/LazyPlaidConnect'
import { Figure } from '@/components/Figure'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { Button } from '@/components/ui/button'
import { ACCOUNT_TYPES } from '@/lib/account-types'
import { formatFullDay } from '@/lib/dates'
import { formatMoney } from '@/lib/money'

const TYPE_ICONS: Record<AccountType, PhosphorIcon> = {
  depository: Bank,
  credit: CreditCard,
  loan: HandCoins,
  investment: ChartLine,
  other: Wallet,
}

export function AccountsPage() {
  const { plaid_configured } = useSession()
  const accounts = useQuery(accountsQuery)
  const { data: dashboard, isPending } = useQuery(dashboardQuery())
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Account | null>(null)

  return (
    <>
      <PageHeader title="Accounts">
        {plaid_configured && (
          <Suspense>
            <PlaidConnect />
          </Suspense>
        )}
        <Button variant="outline" onClick={() => setAdding(true)}>
          Add a CSV account
        </Button>
      </PageHeader>
      <QueryState query={accounts}>
        {(rows) =>
          rows.length === 0 ? (
            <Empty icon={Bank} title="No accounts yet">
              <p>
                {plaid_configured
                  ? 'Connect a bank to sync it every day, or add an account and import CSV files.'
                  : 'Add an account, then import CSV files from your bank. To sync banks automatically, add your Plaid keys to the .env file.'}
              </p>
            </Empty>
          ) : (
            <div className="space-y-8">
              {(isPending || dashboard?.net_worth != null) && (
                <Section className="min-h-16">
                  {dashboard?.net_worth != null && (
                    <Figure amount={dashboard.net_worth} label="net worth" />
                  )}
                </Section>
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
        <Section key={title} title={title}>
          <ul className="rows">
            {rows.map((account) => (
              <AccountRow key={account.id} account={account} onEdit={() => onEdit(account)} />
            ))}
          </ul>
        </Section>
      ),
  )
}

function AccountRow({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const isCsv = account.plaid_item_id === null
  const Icon = TYPE_ICONS[account.type]
  const details = [
    account.institution_name,
    ACCOUNT_TYPES[account.type],
    account.mask && `ending ${account.mask}`,
    account.currency !== 'USD' && `${account.currency}, not in totals`,
    account.closed_at
      ? `closed ${formatFullDay(account.closed_at)}`
      : account.hidden && 'hidden from totals',
  ].filter(Boolean)
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 px-3 py-3.5 sm:flex">
      <Icon weight="duotone" className="size-[1.375rem] shrink-0 text-muted" aria-hidden />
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
            className="inline-flex h-8 items-center pointer-coarse:h-11 rounded-md px-3 text-sm font-medium text-accent transition-colors duration-150 hover:bg-accent-soft"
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
