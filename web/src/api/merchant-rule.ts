import { useQuery } from '@tanstack/react-query'
import { rulesQuery, useSaveRule } from '@/api/queries'
import { useRuleNotice } from '@/api/rule-notice'
import type { CategoryRef, RulePattern, Transaction } from '@/api/types'
import { matchesPattern, steadyPart, type RuleDraft } from '@/lib/rules'
import { nameOf } from '@/lib/transactions'

const LONGEST_RULE = 100

function patternFor({ merchant, description }: Transaction): RulePattern {
  const text = merchant || description
  return {
    field: merchant ? 'merchant' : 'description',
    // Longer text is matched by its beginning.
    match: text.length > LONGEST_RULE ? 'starts_with' : 'equals',
    value: text.slice(0, LONGEST_RULE).trim(),
  }
}

/** Uses one category for every charge from a merchant. */
export function useMerchantRule() {
  const save = useSaveRule()
  const announce = useRuleNotice()
  const { data: rules } = useQuery(rulesQuery)

  function find(transaction: Transaction) {
    const { field, match, value } = patternFor(transaction)
    return rules?.find(
      (rule) =>
        rule.field === field &&
        rule.match === match &&
        rule.value.toLowerCase() === value.toLowerCase(),
    )
  }

  return {
    ready: rules !== undefined && !save.isPending,
    error: save.error,
    isSaved: (transaction: Transaction, category: CategoryRef) =>
      transaction.merchant
        ? find(transaction)?.category_id === category.id
        : rules?.find((rule) => matchesPattern(rule, transaction))?.category_id === category.id,
    /**
     * CSV rows often have no merchant, only a description that differs every time. The person
     * checks which part of it to match before saving, so this returns a start for that.
     */
    draft: ({ merchant, description }: Transaction, category: CategoryRef): RuleDraft | null =>
      merchant
        ? null
        : {
            field: 'description',
            match: 'contains',
            value: steadyPart(description),
            category_id: category.id,
          },
    save(transaction: Transaction, category: CategoryRef, onError?: (error: Error) => void) {
      // Not a `mutate` callback, because those are dropped when the details close first.
      save
        .mutateAsync({
          ...patternFor(transaction),
          id: find(transaction)?.id,
          category_id: category.id,
          // Otherwise a broader rule that is already first would still win.
          first: true,
        })
        .then(
          (rule) => announce(`${nameOf(transaction)} will always be ${category.name}.`, rule),
          (error: Error) => onError?.(error),
        )
    },
  }
}
