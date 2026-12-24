import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { request } from '@/api/client'
import type {
  AssistantAccountEdit,
  AssistantProvider,
  AssistantSettings,
  AssistantSettingsEdit,
} from '@/api/types'

export const assistantSettingsQuery = queryOptions({
  queryKey: ['assistant-settings'],
  queryFn: () => request<AssistantSettings>('GET', '/assistant/settings'),
})

export function useEditAssistant() {
  const client = useQueryClient()
  return useMutation({
    meta: { showsOwnError: true },
    mutationFn: (body: AssistantSettingsEdit) =>
      request<AssistantSettings>('PATCH', '/assistant/settings', { body }),
    onSuccess: (saved) => client.setQueryData(assistantSettingsQuery.queryKey, saved),
  })
}

export const assistantModelsQuery = (provider: AssistantProvider) =>
  queryOptions({
    queryKey: ['assistant-models', provider],
    queryFn: () => request<string[]>('GET', `/assistant/accounts/${provider}/models`),
    staleTime: 5 * 60_000,
    retry: false,
  })

export function useEditAssistantAccount(provider: AssistantProvider) {
  const client = useQueryClient()
  return useMutation({
    meta: { showsOwnError: true },
    mutationFn: (body: AssistantAccountEdit) =>
      request<AssistantSettings>('PATCH', `/assistant/accounts/${provider}`, { body }),
    onSuccess: (saved, { api_key, base_url }) => {
      client.setQueryData(assistantSettingsQuery.queryKey, saved)
      // Another key or server can have other models.
      if (api_key !== undefined || base_url !== undefined) {
        client.removeQueries({ queryKey: assistantModelsQuery(provider).queryKey })
      }
    },
  })
}
