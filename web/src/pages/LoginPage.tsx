import { type FormEvent } from 'react'
import { useLogin } from '@/api/session'
import { Logo } from '@/components/Logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function LoginPage() {
  const login = useLogin()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    login.mutate({ email: String(form.get('email')), password: String(form.get('password')) })
  }

  return (
    <main className="grid min-h-dvh place-items-center px-6 py-12">
      <form onSubmit={submit} className="card stagger w-full max-w-sm space-y-5 p-8">
        <Logo className="size-10 text-accent" />
        <h1 className="text-2xl font-semibold tracking-tight">Log in to Tally</h1>
        <label className="block space-y-1.5 text-sm font-medium">
          <span>Email</span>
          <Input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          <span>Password</span>
          <Input name="password" type="password" autoComplete="current-password" required />
        </label>
        {login.error && (
          <p role="alert" className="text-sm text-over">
            {login.error.message}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={login.isPending}>
          {login.isPending ? 'Logging in' : 'Log in'}
        </Button>
      </form>
    </main>
  )
}
