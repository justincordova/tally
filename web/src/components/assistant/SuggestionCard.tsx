import { Check } from '@phosphor-icons/react'
import { useSuggestion, type Proposal, type Suggestion } from '@/api/suggestions'
import { Button } from '@/components/ui/button'
import { FormError } from '@/components/ui/field'
import { formatDay, formatMonth } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { describePattern } from '@/lib/rules'

function wording(proposal: Proposal): { title: string; detail: string } {
  switch (proposal.kind) {
    case 'budget': {
      const { category, previous_amount: before, amount, month } = proposal
      const from = before === null ? 'New budget' : `Now ${formatMoney(before)}`
      return {
        title: `${category} budget: ${formatMoney(amount)} a month`,
        detail: `${from}. Applies from ${formatMonth(month)} until the next month with its own amount.`,
      }
    }
    case 'category': {
      const { merchant, category, previous_category, date, amount, currency } = proposal
      return {
        title: `${merchant}: ${category}`,
        detail: `${formatMoney(amount, {}, currency)} on ${formatDay(date)}. Now ${previous_category ?? 'uncategorized'}.`,
      }
    }
    case 'rule': {
      const { category, matches } = proposal
      return {
        title: `Always use ${category} when the ${describePattern(proposal)}`,
        detail: `Matches ${matches} past ${matches === 1 ? 'transaction' : 'transactions'}.`,
      }
    }
  }
}

interface SuggestionCardProps {
  suggestion: Suggestion
  onSaved: (saved: Suggestion) => void
}

export function SuggestionCard({ suggestion, onSaved }: SuggestionCardProps) {
  const save = useSuggestion(onSaved)
  const { title, detail } = wording(suggestion.proposal)
  const { applied } = suggestion
  return (
    <section aria-label={`Suggestion: ${title}`} className="card space-y-3 p-4">
      <div>
        <p className="font-semibold break-words">{title}</p>
        <p className="mt-0.5 text-muted">{detail}</p>
      </div>
      <FormError error={save.error} />
      <div className="flex min-h-8 items-center gap-3">
        {applied && (
          <span role="status" className="flex items-center gap-1.5 font-medium text-positive">
            <Check className="size-4" aria-hidden />
            Applied
          </span>
        )}
        <Button
          size="sm"
          variant={applied ? 'ghost' : 'primary'}
          aria-disabled={save.isPending}
          onClick={() => !save.isPending && save.mutate(suggestion)}
        >
          {applied ? 'Undo' : 'Apply'}
        </Button>
      </div>
    </section>
  )
}
