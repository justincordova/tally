import { useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useCreateAccount, useUpdateAccount } from '@/api/queries'
import type { Account, AccountType } from '@/api/types'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ACCOUNT_TYPES } from '@/lib/account-types'
import { currencyOptions } from '@/lib/currencies'
import { parseAmount } from '@/lib/money'
import { showNotice } from '@/lib/notice'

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

interface KindFieldsProps {
  type: AccountType
  currency: string
  onType: (type: AccountType) => void
  onCurrency: (currency: string) => void
}

function KindFields({ type, currency, onType, onCurrency }: KindFieldsProps) {
  return (
    <>
      <Field label="Type">
        <Select
          value={type}
          onChange={onType}
          options={Object.entries(ACCOUNT_TYPES).map(([value, label]) => ({
            value: value as AccountType,
            label,
          }))}
        />
      </Field>
      <Field
        label="Currency"
        hint={
          currency === 'USD'
            ? undefined
            : 'Totals only count US dollars, so this account is listed but left out of them.'
        }
      >
        <Select value={currency} onChange={onCurrency} options={currencyOptions(currency)} />
      </Field>
    </>
  )
}

const isOwed = (type: AccountType) => type === 'credit' || type === 'loan'

export function AddAccount({ onClose }: { onClose: () => void }) {
  const create = useCreateAccount()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('depository')
  const [currency, setCurrency] = useState('USD')
  const [balance, setBalance] = useState('')
  const current_balance = parseAmount(balance)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (current_balance !== null) {
      create.mutate(
        { name, type, currency, current_balance },
        {
          onSuccess: (account) => {
            onClose()
            showNotice({
              message: `${account.name} was added.`,
              tone: 'info',
              action: {
                label: 'Import a file',
                run: () =>
                  void navigate({
                    to: '/accounts/$accountId/import',
                    params: { accountId: String(account.id) },
                  }),
              },
            })
          },
        },
      )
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
            autoFocus
            maxLength={100}
            placeholder="Everyday Checking"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <KindFields type={type} currency={currency} onType={setType} onCurrency={setCurrency} />
        <BalanceField owed={isOwed(type)} value={balance} onChange={setBalance} />
        <FormError error={create.error} />
        <Button type="submit" disabled={current_balance === null} pending={create.isPending}>
          Add account
        </Button>
      </form>
    </Dialog>
  )
}

export function EditAccount({ account, onClose }: { account: Account; onClose: () => void }) {
  const update = useUpdateAccount()
  const isCsv = account.plaid_item_id === null
  const [name, setName] = useState(account.name)
  const [balance, setBalance] = useState(account.current_balance ?? '')
  const [hidden, setHidden] = useState(account.hidden)
  const [type, setType] = useState(account.type)
  const [currency, setCurrency] = useState(account.currency)
  const [closed, setClosed] = useState(account.closed_at !== null)
  const current_balance = parseAmount(balance)

  function submit(event: FormEvent) {
    event.preventDefault()
    const edit = { id: account.id, name, hidden, ...(isCsv && { type, currency, closed }) }
    const balanceChanged = isCsv && !closed && balance !== (account.current_balance ?? '')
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
        {isCsv && (
          <KindFields type={type} currency={currency} onType={setType} onCurrency={setCurrency} />
        )}
        {isCsv && !closed && (
          <BalanceField owed={isOwed(type)} value={balance} onChange={setBalance} />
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
        {isCsv && (
          <label className="flex items-center justify-between gap-4 text-sm">
            <span>
              <span className="block font-medium">Account is closed</span>
              <span className="text-muted">
                Leaves net worth from today. Its transactions stay in your history.
              </span>
            </span>
            <Switch checked={closed} onCheckedChange={setClosed} />
          </label>
        )}
        <FormError error={update.error} />
        <Button type="submit" pending={update.isPending}>
          Save account
        </Button>
      </form>
    </Dialog>
  )
}
