import { useQuery } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { sessionQuery, setupQuery } from '@/api/session'
import { Button } from '@/components/ui/button'
import { LoginPage } from '@/pages/LoginPage'
import { SetupPage } from '@/pages/SetupPage'
import { createAppRouter } from '@/router'

const router = createAppRouter()

export default function App() {
  const { data, error, isPending, refetch } = useQuery(sessionQuery)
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
  if (data || import.meta.env.VITE_STATIC_DEMO === 'true') return <RouterProvider router={router} />
  return <Welcome />
}

function Welcome() {
  const { data, isPending } = useQuery(setupQuery)
  if (isPending) return null
  // A new Tally has nothing to show yet, so it opens where accounts are added.
  if (data?.needed) return <SetupPage onCreated={() => void router.navigate({ to: '/accounts' })} />
  return <LoginPage />
}
