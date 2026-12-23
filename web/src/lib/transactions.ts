import type { Transaction } from '@/api/types'

export const nameOf = ({ merchant, description }: Transaction) => merchant || description

export function categoryLabel({ on_loan, splits, category }: Transaction): string {
  if (on_loan) return 'Transfer'
  if (splits.length > 0) return `Split ${splits.length} ways`
  return category?.name ?? 'Uncategorized'
}
