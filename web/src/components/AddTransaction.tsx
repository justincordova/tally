import { useState, type FormEvent } from 'react'
import { useAddTransaction, useDeleteTransaction } from '@/api/queries'
import { useSession } from '@/api/session'
import type { Account } from '@/api/types'
import { CategoryPicker } from '@/components/CategoryPicker'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { isNegative, parseAmount } from '@/lib/money'
import { showNotice } from '@/lib/notice'

interface AddTransactionProps {
  /** Accounts that don't get their transactions from a bank. */
  accounts: Account[]
  onClose: () => void
}

/** Records something no bank or file will, such as cash. */
export function AddTransaction({ accounts, onClose }: AddTransactionProps) {
  const { today } = useSession()
  const add = useAddTransaction()
  const remove = useDeleteTransaction()
  const [direction, setDirection] = useState<'out' | 'in'>('out')
  const [text, setText] = useState('')
  const [description, setDescription] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [date, setDate] = useState(today)
  const [accountId, setAccountId] = useState(String(accounts[0]?.id ?? ''))
  const [changeBalance, setChangeBalance] = useState(true)
  const amount = parseAmount(text)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!amount || isNegative(amount)) return
    add.mutate(
      {
        account_id: Number(accountId),
        amount: direction === 'out' ? `-${amount}` : amount,
        description,
        date,
        category_id: categoryId,
        notes: '',
        change_balance: changeBalance,
      },
      {
        onSuccess: ({ id }) => {
          onClose()
          showNotice({
            message: `${description.trim()} was added.`,
            tone: 'info',
            action: { label: 'Undo', run: () => remove.mutate(id) },
          })
        },
      },
    )
  }

  return (
    <Dialog open onClose={onClose} title="Add a transaction">
      <form onSubmit={submit} className="space-y-4">
        <Segmented
          label="Direction"
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'out', label: 'Money out' },
            { value: 'in', label: 'Money in' },
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount">
            <MoneyInput required autoFocus placeholder="$0.00" value={text} onChange={setText} />
          </Field>
          <Field label="Date">
            <Input
              type="date"
              required
              max={today}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </Field>
        </div>
        <Field label="Name">
          <Input
            required
            maxLength={100}
            placeholder="Farmers market"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <div className="space-y-1.5 text-sm">
          <p className="font-medium">Category</p>
          <CategoryPicker label="Category" value={categoryId} onChange={setCategoryId} />
        </div>
        {accounts.length > 1 && (
          <Field label="Account">
            <Select
              value={accountId}
              onChange={setAccountId}
              options={accounts.map(({ id, name }) => ({ value: String(id), label: name }))}
            />
          </Field>
        )}
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            <span className="block font-medium">Update the account's balance</span>
            <span className="text-muted">Turn this off if the balance already includes it.</span>
          </span>
          <Switch checked={changeBalance} onCheckedChange={setChangeBalance} />
        </label>
        <FormError error={add.error} />
        <Button type="submit" pending={add.isPending}>
          Add transaction
        </Button>
      </form>
    </Dialog>
  )
}
