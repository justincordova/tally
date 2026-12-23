import { useQuery } from '@tanstack/react-query'
import { sessionQuery } from '@/api/session'
import { Button } from '@/components/ui/button'
import { LoginPage } from '@/pages/LoginPage'

export default function App() {
  const { data, error, isPending, refetch } = useQuery(sessionQuery)
  if (isPending) return null
  if (error) {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 px-6 text-center">
        <p role="alert">{error.message}</p>
        <Button onClick={() => void refetch()}>Try again</Button>
      </main>
    )
  }
  return data ? <p>{data.email}</p> : <LoginPage />
}
