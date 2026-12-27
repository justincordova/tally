import { useEffect, type FormEvent, type ReactNode } from 'react'
import { Logo } from '@/components/Logo'

interface WelcomeFormProps {
  title: string
  onSubmit: (values: { email: string; password: string }) => void
  /** The way to the other form. */
  other?: { question: string; label: string; onClick: () => void }
  children: ReactNode
}

/** The page around the login and sign-up forms. Both have an email and a password. */
export function WelcomeForm({ title, onSubmit, other, children }: WelcomeFormProps) {
  useEffect(() => {
    document.title = `${title} - Tally`
  }, [title])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    onSubmit({ email: String(form.get('email')), password: String(form.get('password')) })
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <div className="grid place-items-center bg-pine py-12 text-on-pine max-lg:hidden">
        <p className="flex items-center gap-4 font-display text-5xl font-semibold tracking-tight">
          <Logo className="size-12 text-[#8fe0b8]" />
          Tally
        </p>
      </div>
      <form
        onSubmit={submit}
        className="mx-auto animate-rise w-full max-w-sm space-y-5 self-center px-6 py-12"
      >
        <Logo className="size-10 text-accent lg:hidden" />
        <h1 className="font-display text-3xl font-semibold tracking-tight">{title}</h1>
        {children}
        {other && (
          <p className="text-center text-muted">
            {other.question}{' '}
            <button type="button" onClick={other.onClick} className="text-link pointer-coarse:py-3">
              {other.label}
            </button>
          </p>
        )}
      </form>
    </main>
  )
}
