import {
  queryOptions,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
  type QueryClient,
} from '@tanstack/react-query'
import { ApiError, request, setCsrfToken } from '@/api/client'
import type { AuthOptions, ProfileEdit, SessionInfo } from '@/api/types'
import { useIsGone } from '@/api/use-is-gone'
import { dismissNotice } from '@/lib/notice'
import { savePreference } from '@/lib/preferences'

/** Set when a session runs out by itself, so the login page can say why it's showing. */
export const sessionEndedKey = ['session-ended']

/** Changes whenever this browser logs in or out, so other open tabs can check their session. */
export const SESSION_CHANGED = 'tally-session-changed'
const tellOtherTabs = () => savePreference(SESSION_CHANGED, String(Date.now()))

let lastUser: number | null = null
let leavePage = () => {}

let visit = 0
/** Changes when somebody logs out or another person logs in. */
export const currentVisit = () => visit

/** Drops everything that belongs to the person who was here. */
function forget(client: QueryClient) {
  visit++
  client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' })
  client.getMutationCache().clear()
  dismissNotice()
}

/** Sets how to leave a page that belongs to the last person when somebody else logs in. */
export function onUserChange(leave: () => void) {
  leavePage = leave
}

/** Forgets everything loaded for the last person if this session is somebody else's. */
function prepareFor(client: QueryClient, session: SessionInfo) {
  setCsrfToken(session.csrf_token)
  if (lastUser !== null && lastUser !== session.user_id) {
    forget(client)
    leavePage()
  }
  lastUser = session.user_id
}

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async ({ client }): Promise<SessionInfo | null> => {
    try {
      const session = await request<SessionInfo>('GET', '/auth/session')
      prepareFor(client, session)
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

/** Whether anyone has an account yet, and whether new ones are allowed. */
export const authOptionsQuery = queryOptions({
  queryKey: ['auth-options'],
  queryFn: () => request<AuthOptions>('GET', '/auth/options'),
})

function useStartSession(path: '/auth/login' | '/auth/signup', beforeOpening?: () => void) {
  const client = useQueryClient()
  return useMutation({
    meta: { isLogin: true },
    mutationFn: (body: { email: string; password: string }) =>
      request<SessionInfo>('POST', path, { body }),
    onSuccess: (session) => {
      prepareFor(client, session)
      // Saving the session removes the form, so anything it still has to do comes first.
      beforeOpening?.()
      client.removeQueries({ queryKey: sessionEndedKey })
      client.removeQueries({ queryKey: authOptionsQuery.queryKey })
      client.setQueryData(sessionQuery.queryKey, session)
      tellOtherTabs()
    },
  })
}

export const useLogin = () => useStartSession('/auth/login')
export const useSignUp = (beforeOpening: () => void) =>
  useStartSession('/auth/signup', beforeOpening)

export function useEditProfile() {
  const client = useQueryClient()
  const isGone = useIsGone()
  return useMutation({
    meta: { showsOwnError: true, isGone },
    mutationFn: (body: ProfileEdit) => request<SessionInfo>('PATCH', '/auth/profile', { body }),
    onSuccess: (session) => client.setQueryData(sessionQuery.queryKey, session),
  })
}

export const useLogoutOthers = () =>
  useMutation({ mutationFn: () => request<void>('POST', '/auth/logout-others') })

function useLeave() {
  const client = useQueryClient()
  return () => {
    client.setQueryData(sessionQuery.queryKey, null)
    forget(client)
    tellOtherTabs()
  }
}

export const useLogout = () =>
  useMutation({
    mutationFn: () => request<void>('POST', '/auth/logout'),
    onSuccess: useLeave(),
  })

export function useDeleteAccount() {
  const client = useQueryClient()
  return useMutation({
    meta: { showsOwnError: true, isGone: useIsGone() },
    mutationFn: (current_password: string) =>
      request<void>('POST', '/auth/delete-account', { body: { current_password } }),
    onSuccess: useLeave(),
    // Some banks may be gone already, even though the account isn't.
    onError: () => client.invalidateQueries(),
  })
}
