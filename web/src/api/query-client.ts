import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import { sessionEndedKey, sessionQuery } from '@/api/session'
import { showNotice } from '@/lib/notice'

export function createQueryClient(): QueryClient {
  /** An expired session sends the user back to the login page. */
  function handleExpiry(error: Error): boolean {
    if (!(error instanceof ApiError) || error.status !== 401) return false
    if (client.getQueryData(sessionQuery.queryKey)) {
      client.setQueryData(sessionEndedKey, true)
      client.setQueryData(sessionQuery.queryKey, null)
    }
    return true
  }

  const client = new QueryClient({
    defaultOptions: {
      // Tally usually runs on this computer, so it works without an internet connection.
      mutations: { networkMode: 'always' },
      queries: {
        networkMode: 'always',
        staleTime: 30_000,
        retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status >= 400),
      },
    },
    queryCache: new QueryCache({ onError: handleExpiry }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _result, mutation) => {
        // The login form's own 401 means a wrong password, not an expired session.
        if (mutation.meta?.isLogin || handleExpiry(error)) return
        // Once its form has closed, a failed save would otherwise go unnoticed.
        if (mutation.meta?.showsOwnError && !mutation.meta.isGone?.()) return
        showNotice({ message: error.message, tone: 'error' })
      },
    }),
  })
  return client
}
