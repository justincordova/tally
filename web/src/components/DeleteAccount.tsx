import { useState, type FormEvent } from 'react'
import { buildUrl } from '@/api/client'
import { useDeleteAccount } from '@/api/session'
import { Section } from '@/components/Section'
import { SettingRow } from '@/components/SettingRow'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export function DeleteAccount() {
  const [open, setOpen] = useState(false)
  return (
    <Section title="Delete account">
      <SettingRow
        label="Delete my account"
        hint="Disconnects your banks and erases everything you have in Tally."
      >
        <Button variant="danger" onClick={() => setOpen(true)}>
          Delete account
        </Button>
      </SettingRow>
      {open && <ConfirmDelete onClose={() => setOpen(false)} />}
    </Section>
  )
}

function ConfirmDelete({ onClose }: { onClose: () => void }) {
  const remove = useDeleteAccount()
  const [password, setPassword] = useState('')

  function submit(event: FormEvent) {
    event.preventDefault()
    remove.mutate(password)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Delete your account?"
      description="Your accounts, transactions, budgets, and rules are erased for good. Existing backups still hold them until newer ones replace them."
    >
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm">
          <a href={buildUrl('/transactions/export', {})} download className="text-link">
            Download your transactions
          </a>{' '}
          first if you might want them.
        </p>
        <Field label="Your password, to confirm">
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <FormError error={remove.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="danger" pending={remove.isPending}>
            {remove.isPending ? 'Deleting' : 'Delete everything'}
          </Button>
          <Button variant="outline" onClick={onClose}>
            Keep my account
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
