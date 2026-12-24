import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { sessionEndedKey, useLogin } from '@/api/session'
import { Logo } from '@/components/Logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function LoginPage() {
  const login = useLogin()
  const client = useQueryClient()
  const [ended] = useState(() => client.getQueryData(sessionEndedKey) === true)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    login.mutate({ email: String(form.get('email')), password: String(form.get('password')) })
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <div className="slab grid place-items-center rounded-none py-12 max-lg:hidden">
        <p className="flex items-center gap-4 font-display text-5xl font-semibold tracking-tight">
          <Logo className="size-12 text-accent" />
          Tally
        </p>
      </div>
      <form
        onSubmit={submit}
        className="stagger mx-auto w-full max-w-sm space-y-5 self-center px-6 py-12"
      >
        <Logo className="size-10 text-accent lg:hidden" />
        <h1 className="font-display text-3xl font-semibold tracking-tight">Log in to Tally</h1>
        {ended && (
          <p role="status" className="text-sm text-muted">
            Your session ended. Log in again to continue.
          </p>
        )}
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Email</span>
          <Input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Password</span>
          <Input name="password" type="password" autoComplete="current-password" required />
        </label>
        {login.error && (
          <p role="alert" className="text-sm text-over">
            {login.error.message}
          </p>
        )}
        <Button type="submit" className="w-full" pending={login.isPending}>
          {login.isPending ? 'Logging in' : 'Log in'}
        </Button>
      </form>
    </main>
  )
}
