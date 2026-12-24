import type { AccountType } from '@/api/types'

export const ACCOUNT_TYPES: Record<AccountType, string> = {
  depository: 'Checking or savings',
  credit: 'Credit card',
  loan: 'Loan',
  investment: 'Investment',
  other: 'Other',
}
