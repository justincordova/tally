import { useState } from 'react'
import { useSignUp } from '@/api/session'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { WelcomeForm } from '@/components/WelcomeForm'

interface SignUpPageProps {
  /** Runs before the app opens. */
  onCreated: () => void
  onLogin: () => void
}

export function SignUpPage({ onCreated, onLogin }: SignUpPageProps) {
  const signUp = useSignUp(onCreated)
  const [shown, setShown] = useState(false)

  return (
    <WelcomeForm
      title="Create your account"
      onSubmit={(values) => signUp.mutate(values)}
      other={{ question: 'Already have an account?', label: 'Log in', onClick: onLogin }}
    >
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
      <FormError error={signUp.error} />
      <div className="grid gap-2">
        <Button type="submit" pending={signUp.isPending}>
          {signUp.isPending ? 'Creating your account' : 'Create account'}
        </Button>
        <Button variant="ghost" onClick={() => setShown(!shown)}>
          {shown ? 'Hide password' : 'Show password'}
        </Button>
      </div>
    </WelcomeForm>
  )
}
