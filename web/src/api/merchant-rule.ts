import { useQuery } from '@tanstack/react-query'
import { rulesQuery, useSaveRule } from '@/api/queries'
import type { CategoryRef, RulePattern, Transaction } from '@/api/types'
import { showNotice } from '@/lib/notice'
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
      find(transaction)?.category_id === category.id,
    save(transaction: Transaction, category: CategoryRef, onError?: (error: Error) => void) {
      save.mutate(
        {
          ...patternFor(transaction),
          id: find(transaction)?.id,
          category_id: category.id,
          // Otherwise a broader rule that is already first would still win.
          first: true,
        },
        {
          onSuccess: () =>
            showNotice({
              message: `${nameOf(transaction)} will always be ${category.name}.`,
              tone: 'info',
            }),
          onError,
        },
      )
    },
  }
}
