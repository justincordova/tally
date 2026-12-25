import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { sessionEndedKey, useLogin } from '@/api/session'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { WelcomeForm } from '@/components/WelcomeForm'

export function LoginPage() {
  const login = useLogin()
  const client = useQueryClient()
  const [ended] = useState(() => client.getQueryData(sessionEndedKey) === true)

  return (
    <WelcomeForm title="Log in to Tally" onSubmit={(values) => login.mutate(values)}>
      {ended && (
        <p role="status" className="text-sm text-muted">
          Your session ended. Log in again to continue.
        </p>
      )}
      <Field label="Email">
        <Input name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <Field label="Password">
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      <FormError error={login.error} />
      <Button type="submit" className="w-full" pending={login.isPending}>
        {login.isPending ? 'Logging in' : 'Log in'}
      </Button>
    </WelcomeForm>
  )
}
