import { useState } from 'react'
import { useSetup } from '@/api/session'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { WelcomeForm } from '@/components/WelcomeForm'

/** Shown once, before Tally has its one account. `onCreated` runs before the app opens. */
export function SetupPage({ onCreated }: { onCreated: () => void }) {
  const setup = useSetup(onCreated)
  const [shown, setShown] = useState(false)

  return (
    <WelcomeForm title="Create your account" onSubmit={(values) => setup.mutate(values)}>
      <p className="text-muted">Tally is made for one person, so you only do this once.</p>
      <Field label="Email" hint="Only for logging in. Tally never sends email.">
        <Input name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <Field label="Password" hint="At least 12 characters.">
        <Input
          name="password"
          type={shown ? 'text' : 'password'}
          autoComplete="new-password"
          required
          minLength={12}
        />
      </Field>
      <FormError error={setup.error} />
      <div className="grid gap-2">
        <Button type="submit" pending={setup.isPending}>
          {setup.isPending ? 'Creating your account' : 'Create account'}
        </Button>
        <Button variant="ghost" onClick={() => setShown(!shown)}>
          {shown ? 'Hide password' : 'Show password'}
        </Button>
      </div>
    </WelcomeForm>
  )
}
