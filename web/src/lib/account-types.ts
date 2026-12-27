import type { Account, AccountType } from '@/api/types'

export const ACCOUNT_TYPES: Record<AccountType, string> = {
  depository: 'Checking or savings',
  credit: 'Credit card',
  loan: 'Loan',
  investment: 'Investment',
  other: 'Other',
}

/** Accounts at a bank only get what the bank sends. */
export const takesOwnTransactions = ({ plaid_item_id, hidden, closed_at }: Account) =>
  plaid_item_id === null && !hidden && closed_at === null
