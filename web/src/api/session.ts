import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { ApiError, request, setCsrfToken } from '@/api/client'
import type { ProfileEdit, SessionInfo, SetupStatus } from '@/api/types'

/** Set when a session runs out by itself, so the login page can say why it's showing. */
export const sessionEndedKey = ['session-ended']

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async ({ client }): Promise<SessionInfo | null> => {
    try {
      const session = await request<SessionInfo>('GET', '/auth/session')
      setCsrfToken(session.csrf_token)
      const before = client.getQueryData<SessionInfo | null>(['session'])
      if (before && before.today !== session.today) {
        void client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'session' })
      }
      return session
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        if (client.getQueryData(['session'])) client.setQueryData(sessionEndedKey, true)
        return null
      }
      throw error
    }
  },
  // Checked again so a tab left open notices a new day or an expired session.
  staleTime: 5 * 60_000,
  refetchInterval: 5 * 60_000,
})

export function useSession(): SessionInfo {
  const { data } = useSuspenseQuery(sessionQuery)
  if (!data) throw new Error('useSession needs a logged-in page')
  return data
}

/** Whether Tally still needs its one account. Asked only while nobody is logged in. */
export const setupQuery = queryOptions({
  queryKey: ['setup'],
  queryFn: () => request<SetupStatus>('GET', '/auth/setup'),
  staleTime: Infinity,
})

function useStartSession(path: '/auth/login' | '/auth/setup', beforeOpening?: () => void) {
  const client = useQueryClient()
  return useMutation({
    meta: { isLogin: true },
    mutationFn: (body: { email: string; password: string }) =>
      request<SessionInfo>('POST', path, { body }),
    onSuccess: (session) => {
      setCsrfToken(session.csrf_token)
      // Saving the session removes the form, so anything it still has to do comes first.
      beforeOpening?.()
      client.removeQueries({ queryKey: sessionEndedKey })
      client.setQueryData(setupQuery.queryKey, { needed: false })
      client.setQueryData(sessionQuery.queryKey, session)
    },
  })
}

export const useLogin = () => useStartSession('/auth/login')
export const useSetup = (beforeOpening: () => void) => useStartSession('/auth/setup', beforeOpening)

export function useEditProfile() {
  const client = useQueryClient()
  return useMutation({
    meta: { showsOwnError: true },
    mutationFn: (body: ProfileEdit) => request<SessionInfo>('PATCH', '/auth/profile', { body }),
    onSuccess: (session) => client.setQueryData(sessionQuery.queryKey, session),
  })
}

export const useLogoutOthers = () =>
  useMutation({ mutationFn: () => request<void>('POST', '/auth/logout-others') })

export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => request<void>('POST', '/auth/logout'),
    onSuccess: () => {
      client.setQueryData(sessionQuery.queryKey, null)
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' })
    },
  })
}
