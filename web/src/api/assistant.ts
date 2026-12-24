import { useRef, useState } from 'react'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError, request, streamLines } from '@/api/client'
import type {
  AssistantAccountEdit,
  AssistantProvider,
  AssistantSettings,
  AssistantSettingsEdit,
  BudgetMonth,
  Rule,
  RulePattern,
  Transaction,
} from '@/api/types'
import { formatMonth } from '@/lib/dates'
import { formatMoney, toCents } from '@/lib/money'

/** A change the assistant suggests. Only the person can apply it. */
export type Proposal =
  | {
      kind: 'budget'
      category_id: number
      category: string
      month: string
      amount: string
      previous_amount: string | null
    }
  | {
      kind: 'category'
      transaction_id: number
      merchant: string
      date: string
      amount: string
      currency: string
      category_id: number
      category: string
      previous_category: string | null
    }
  | ({ kind: 'rule'; category_id: number; category: string; matches: number } & RulePattern)

type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; label: string }
  | { type: 'proposal'; proposal: Proposal }
  | { type: 'done' }
  | { type: 'error'; message: string }

export interface Suggestion {
  proposal: Proposal
  applied: boolean
  /** Puts things back. Recorded when the change is applied, not when it was suggested. */
  undo?: () => Promise<void>
}

export interface Turn {
  id: number
  question: string
  answer: string
  /** What the assistant is looking up right now. */
  activity: string | null
  suggestions: Suggestion[]
  error: string | null
}

// The API accepts 40 messages, and each earlier turn is two.
const TURNS_SENT = 19
// It also refuses messages over 20,000 characters.
const LONGEST_MESSAGE = 15_000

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

function describe(proposal: Proposal): string {
  switch (proposal.kind) {
    case 'budget':
      return `${proposal.category} budget of ${formatMoney(proposal.amount)} from ${formatMonth(proposal.month)}`
    case 'category':
      return `transaction ${proposal.transaction_id} (${proposal.merchant}) to ${proposal.category}`
    case 'rule':
      return `rule "${proposal.field} ${proposal.match} ${proposal.value}" to ${proposal.category}`
  }
}

/** Tells the assistant which of its suggestions the person really applied. */
function outcomes(turn: Turn | undefined): string {
  if (!turn?.suggestions.length) return ''
  const lines = turn.suggestions.map(
    ({ proposal, applied }) => `[${applied ? 'Applied' : 'Not applied'}: ${describe(proposal)}]`,
  )
  return `${lines.join('\n')}\n\n`
}

/** Keeps the end, which holds the question itself. */
const clip = (text: string) => text.trim().slice(-LONGEST_MESSAGE)

type Message = { role: 'user' | 'assistant'; text: string }

function toMessages(turns: Turn[], question: string): Message[] {
  const kept = turns.slice(-TURNS_SENT)
  return [
    ...kept.flatMap((turn, index): Message[] => [
      { role: 'user', text: clip(outcomes(kept[index - 1]) + turn.question) },
      { role: 'assistant', text: clip(turn.answer) || 'I had no answer to that.' },
    ]),
    { role: 'user', text: clip(outcomes(kept.at(-1)) + question) },
  ]
}

async function readBudget({ month, category_id }: Extract<Proposal, { kind: 'budget' }>) {
  const { categories } = await request<BudgetMonth>('GET', '/budgets', { query: { month } })
  const row = categories.find((category) => category.category_id === category_id)
  if (!row) throw new Error('That category no longer exists.')
  return row
}

/** Saves a suggestion, and returns how to undo it without losing a newer edit. */
async function apply(proposal: Proposal): Promise<() => Promise<void>> {
  switch (proposal.kind) {
    case 'budget': {
      const { month, amount, category_id } = proposal
      const path = `/budgets/${category_id}`
      const before = await readBudget(proposal)
      await request('PUT', path, { body: { month, amount } })
      return async () => {
        const now = await readBudget(proposal)
        if (now.budget === null || toCents(now.budget) !== toCents(amount)) {
          throw new Error('This budget has changed since. Edit it on the Budgets page instead.')
        }
        if (before.set_this_month) {
          await request('PUT', path, { body: { month, amount: before.budget } })
        } else {
          await request('DELETE', path, { query: { month } })
        }
      }
    }
    case 'category': {
      const path = `/transactions/${proposal.transaction_id}`
      const manualCategory = async () => {
        const { category, category_source } = await request<Transaction>('GET', path)
        return category_source === 'manual' ? (category?.id ?? null) : null
      }
      const before = await manualCategory()
      await request('PATCH', path, { body: { category_id: proposal.category_id } })
      return async () => {
        if ((await manualCategory()) !== proposal.category_id) {
          throw new Error('This category has changed since. Edit it on the Activity page instead.')
        }
        await request('PATCH', path, { body: { category_id: before } })
      }
    }
    case 'rule': {
      const { field, match, value, category_id } = proposal
      const body = { field, match, value, category_id }
      const { id } = await request<Rule>('POST', '/rules', { body })
      return async () => {
        try {
          await request('DELETE', `/rules/${id}`)
        } catch (error) {
          // Already deleted on the Categories page.
          if (!(error instanceof ApiError && error.status === 404)) throw error
        }
      }
    }
  }
}

/** Applies a suggestion, or takes it back. */
export function useSuggestion(onSaved: (saved: Suggestion) => void) {
  const client = useQueryClient()
  return useMutation({
    meta: { showsOwnError: true },
    mutationFn: async ({ proposal, undo }: Suggestion): Promise<Suggestion> => {
      if (!undo) return { proposal, applied: true, undo: await apply(proposal) }
      await undo()
      return { proposal, applied: false }
    },
    onSuccess: (saved) => {
      onSaved(saved)
      return client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'session' })
    },
  })
}

/** One conversation. It lives in memory only, and is gone after a reload. */
export function useConversation() {
  const [turns, setTurns] = useState<Turn[]>([])
  const stopper = useRef<AbortController | null>(null)
  const nextId = useRef(1)

  function edit(id: number, change: (turn: Turn) => Partial<Turn>) {
    setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, ...change(turn) } : turn)))
  }

  function receive(id: number, event: ChatEvent) {
    switch (event.type) {
      case 'text':
        return edit(id, ({ answer }) => ({ answer: answer + event.text, activity: null }))
      case 'tool':
        // A lookup starts a new paragraph if the answer goes on after it.
        return edit(id, ({ answer }) => ({
          answer: answer && !answer.endsWith('\n\n') ? `${answer}\n\n` : answer,
          activity: event.label,
        }))
      case 'proposal':
        return edit(id, ({ suggestions }) => ({
          suggestions: [...suggestions, { proposal: event.proposal, applied: false }],
        }))
      case 'error':
        return edit(id, () => ({ error: event.message }))
    }
  }

  // A mutation, so an expired session returns to the login page like everywhere else.
  const ask = useMutation({
    meta: { showsOwnError: true },
    mutationFn: async ({ id, messages }: { id: number; messages: Message[] }) => {
      const stop = new AbortController()
      stopper.current = stop
      let finished = false
      try {
        for await (const event of streamLines<ChatEvent>(
          '/assistant/chat',
          { messages },
          stop.signal,
        )) {
          if (event.type === 'done' || event.type === 'error') finished = true
          receive(id, event)
        }
      } catch (error) {
        if (stop.signal.aborted) return
        throw error
      }
      if (!finished) throw new Error('The answer was cut off. Ask again to get the rest.')
    },
    onError: (error, { id }) =>
      edit(id, () => ({
        error:
          error instanceof TypeError ? 'The connection dropped. Try asking again.' : error.message,
      })),
    onSettled: (_data, _error, { id }) => edit(id, () => ({ activity: null })),
  })

  return {
    turns,
    busy: ask.isPending,
    send(question: string) {
      const id = nextId.current++
      const turn = { id, question, answer: '', activity: null, suggestions: [], error: null }
      setTurns((all) => [...all, turn])
      ask.mutate({ id, messages: toMessages(turns, question) })
    },
    stop: () => stopper.current?.abort(),
    clear() {
      stopper.current?.abort()
      setTurns([])
    },
    saveSuggestion(id: number, index: number, saved: Suggestion) {
      edit(id, ({ suggestions }) => ({
        suggestions: suggestions.map((old, at) => (at === index ? saved : old)),
      }))
    },
  }
}
