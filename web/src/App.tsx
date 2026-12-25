import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { authOptionsQuery, onUserChange, SESSION_CHANGED, sessionQuery } from '@/api/session'
import { Button } from '@/components/ui/button'
import { LoginPage } from '@/pages/LoginPage'
import { SignUpPage } from '@/pages/SignUpPage'
import { createAppRouter } from '@/router'

const router = createAppRouter()
onUserChange(() => void router.navigate({ to: '/' }))

export default function App() {
  const { data, error, isPending, refetch } = useQuery(sessionQuery)

  useEffect(() => {
    const check = (event: StorageEvent) => {
      if (event.key === SESSION_CHANGED) void refetch()
    }
    window.addEventListener('storage', check)
    return () => window.removeEventListener('storage', check)
  }, [refetch])

  if (isPending) return null
  if (error && data === undefined) {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 px-6 text-center">
        <p role="alert">{error.message}</p>
        <Button onClick={() => void refetch()}>Try again</Button>
      </main>
    )
  }
  // Written out in full here, so that the bundler can leave the unused branch out of the build.
  if (data || import.meta.env.VITE_STATIC_DEMO === 'true') {
    // The key starts every page over for another person, so nothing on screen carries across.
    return <RouterProvider key={data?.user_id} router={router} />
  }
  return <Welcome />
}

function Welcome() {
  const { data, isPending } = useQuery(authOptionsQuery)
  const [choice, setChoice] = useState<'login' | 'signup' | null>(null)
  if (isPending) return null
  // The first person here has no account to log in to.
  const page = choice ?? (data?.has_accounts === false ? 'signup' : 'login')
  if (page === 'signup') {
    return (
      <SignUpPage
        // A new account has nothing to show yet, so it opens where accounts are added.
        onCreated={() => void router.navigate({ to: '/accounts' })}
        onLogin={() => setChoice('login')}
      />
    )
  }
  return <LoginPage onSignUp={data?.can_sign_up ? () => setChoice('signup') : undefined} />
}
