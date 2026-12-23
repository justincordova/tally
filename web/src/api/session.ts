import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { ApiError, request, setCsrfToken } from '@/api/client'

export interface SessionInfo {
  email: string
  csrf_token: string
  mode: 'demo' | 'sandbox' | 'production'
  today: string
  plaid_configured: boolean
}

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async (): Promise<SessionInfo | null> => {
    try {
      const session = await request<SessionInfo>('GET', '/auth/session')
      setCsrfToken(session.csrf_token)
      return session
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null
      throw error
    }
  },
  staleTime: Infinity,
})

export function useSession(): SessionInfo {
  const { data } = useSuspenseQuery(sessionQuery)
  if (!data) throw new Error('useSession needs a logged-in page')
  return data
}

export function useLogin() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { email: string; password: string }) =>
      request<SessionInfo>('POST', '/auth/login', { body }),
    onSuccess: (session) => {
      setCsrfToken(session.csrf_token)
      client.setQueryData(sessionQuery.queryKey, session)
    },
  })
}

export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => request<void>('POST', '/auth/logout'),
    onSuccess: () => {
      client.clear()
      client.setQueryData(sessionQuery.queryKey, null)
    },
  })
}
