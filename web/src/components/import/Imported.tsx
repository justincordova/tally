import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { useUndoImport, useUpdateAccount } from '@/api/queries'
import type { Account, ImportResult } from '@/api/types'
import { StepHeading } from '@/components/import/StepHeading'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { ConfirmButton } from '@/components/ui/confirm-button'
import { Field, FormError } from '@/components/ui/field'
import { parseAmount } from '@/lib/money'

interface ImportedProps {
  account: Account
  result: ImportResult
  onRestart: () => void
}

/** What was saved, and the few things worth doing next. */
export function Imported({ account, result, onRestart }: ImportedProps) {
  const undo = useUndoImport()
  const { imported, uncategorized } = result
  const others = [
    result.duplicates > 0 && `${result.duplicates} already in Tally`,
    result.skipped > 0 && `${result.skipped} left out`,
  ].filter(Boolean)
  return (
    <section className="card max-w-2xl space-y-5 p-6">
      <div>
        <StepHeading className="text-lg">
          {imported === 1 ? '1 transaction' : `${imported} transactions`} imported
        </StepHeading>
        {others.length > 0 && <p className="mt-1 text-muted">{others.join(', ')}.</p>}
      </div>
      {uncategorized > 0 && (
        <p>
          {uncategorized === 1 ? '1 still needs' : `${uncategorized} still need`} a category.{' '}
          <Link
            to="/activity"
            search={{ account: account.id, category: 'none' }}
            className="text-link"
          >
            {uncategorized === 1 ? 'Choose it' : 'Choose them'}
          </Link>
          <span className="mt-1 block text-sm text-muted">
            Give payments to a credit card the "Credit card payment" category, so that money isn't
            counted twice.
          </span>
        </p>
      )}
      {imported > 0 && <UpdateBalance account={account} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={onRestart}>
          Import another file
        </Button>
        {imported > 0 && (
          <ConfirmButton
            label="Undo this import"
            keepLabel="Keep it"
            pending={undo.isPending}
            onConfirm={() => undo.mutate(result.run_id, { onSuccess: onRestart })}
          />
        )}
      </div>
      <Link to="/activity" search={{ account: account.id }} className="text-link">
        See {account.name} activity
      </Link>
    </section>
  )
}

function UpdateBalance({ account }: { account: Account }) {
  const update = useUpdateAccount()
  const [balance, setBalance] = useState(account.current_balance ?? '')
  const current_balance = parseAmount(balance)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (current_balance !== null) update.mutate({ id: account.id, current_balance })
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <Field
        label={account.is_liability ? 'Amount you owe now' : 'Current balance'}
        hint="The file doesn't include it. Net worth uses this number."
      >
        <MoneyInput allowNegative required value={balance} onChange={setBalance} />
      </Field>
      <FormError error={update.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="outline" size="sm" pending={update.isPending}>
          Update balance
        </Button>
        <p role="status" className="text-sm text-muted">
          {update.isSuccess && 'Saved'}
        </p>
      </div>
    </form>
  )
}
