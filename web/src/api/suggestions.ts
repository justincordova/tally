import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError, request } from '@/api/client'
import type { BudgetMonth, Rule, RulePattern, Transaction } from '@/api/types'
import { useIsGone } from '@/api/use-is-gone'
import { formatMonth } from '@/lib/dates'
import { formatMoney, toCents } from '@/lib/money'
import { describePattern } from '@/lib/rules'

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

export interface Suggestion {
  proposal: Proposal
  applied: boolean
  /** Puts things back. Recorded when the change is applied, not when it was suggested. */
  undo?: () => Promise<void>
}

export function describeProposal(proposal: Proposal): string {
  switch (proposal.kind) {
    case 'budget':
      return `${proposal.category} budget of ${formatMoney(proposal.amount)} from ${formatMonth(proposal.month)}`
    case 'category':
      return `transaction ${proposal.transaction_id} (${proposal.merchant}) to ${proposal.category}`
    case 'rule':
      return `rule: ${describePattern(proposal)} to ${proposal.category}`
  }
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
      // First, or an older rule that also matches would win and nothing would change.
      const body = { field, match, value, category_id, first: true }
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
  const isGone = useIsGone()
  return useMutation({
    meta: { showsOwnError: true, isGone },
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
