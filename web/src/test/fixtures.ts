import type {
  AssistantAccount,
  AssistantSettings,
  Account,
  BudgetMonth,
  Category,
  CategoryBudget,
  CategoryRef,
  Dashboard,
  PlaidItem,
  Rule,
  Series,
  SessionInfo,
  SpendingReport,
  SyncRun,
  Transaction,
} from '@/api/types'

/** Every fixture is generated data, seen on Wednesday, December 23, 2026. */
const TODAY = '2026-12-23'

export const session: SessionInfo = {
  user_id: 1,
  name: 'Test Person',
  email: 'me@example.com',
  csrf_token: 'csrf-token',
  mode: 'sandbox',
  today: TODAY,
  plaid_configured: true,
}

const category = (
  id: number,
  name: string,
  group: string,
  icon: string,
  kind: Category['kind'] = 'expense',
): Category => ({ id, name, group, icon, kind, rollover_from: null })

export const groceries = category(1, 'Groceries', 'Food', 'shopping-basket')
export const dining = category(2, 'Dining out', 'Food', 'utensils')
export const rent = category(3, 'Rent', 'Home', 'house')
export const salary = category(4, 'Salary', 'Income', 'briefcase', 'income')
export const categories = [groceries, dining, rent, salary]

export const refTo = ({ id, name, icon, kind }: Category): CategoryRef => ({ id, name, icon, kind })

export const makeAccount = (fields: Partial<Account> = {}): Account => ({
  id: 1,
  plaid_item_id: null,
  institution_name: null,
  name: 'Everyday Checking',
  mask: null,
  type: 'depository',
  subtype: null,
  currency: 'USD',
  current_balance: '2500.00',
  is_liability: false,
  hidden: false,
  closed_at: null,
  ...fields,
})

export const makeTransaction = (fields: Partial<Transaction> = {}): Transaction => ({
  id: 1,
  account_id: 1,
  account_name: 'Everyday Checking',
  currency: 'USD',
  effective_date: '2026-12-22',
  posted_date: '2026-12-22',
  bank_date: '2026-12-22',
  counted_on: null,
  source: 'plaid',
  amount: '-12.50',
  merchant: 'Blue Door Coffee',
  description: 'BLUE DOOR COFFEE 0042',
  pending: false,
  category: refTo(dining),
  category_source: 'plaid',
  on_loan: false,
  splits: [],
  notes: '',
  excluded: false,
  reviewed: false,
  auto_reviewed: false,
  recurring_series_id: null,
  ...fields,
})

export const makeBudget = (fields: Partial<CategoryBudget> = {}): CategoryBudget => ({
  next_budget: fields.budget === undefined ? '400.00' : fields.budget,
  category_id: groceries.id,
  name: groceries.name,
  group: groceries.group,
  icon: groceries.icon,
  rollover: false,
  set_this_month: false,
  net_spending: '358.00',
  recent_average: null,
  budget: '400.00',
  carry: '0.00',
  available: '400.00',
  left: '42.00',
  status: 'on_track',
  ...fields,
})

export const overBudget = makeBudget({
  category_id: dining.id,
  name: dining.name,
  icon: dining.icon,
  net_spending: '118.00',
  budget: '100.00',
  available: '100.00',
  left: '-18.00',
  status: 'over',
})

export const noBudget = makeBudget({
  category_id: rent.id,
  name: rent.name,
  group: rent.group,
  icon: rent.icon,
  net_spending: '1450.00',
  budget: null,
  carry: null,
  available: null,
  left: null,
  status: null,
})

export const makeBudgetMonth = (fields: Partial<BudgetMonth> = {}): BudgetMonth => ({
  month: '2026-12',
  available: '500.00',
  net_spending: '476.00',
  left: '24.00',
  unbudgeted_spending: '1450.00',
  average_income: '4300.00',
  bills: [],
  categories: [makeBudget(), overBudget, noBudget],
  ...fields,
})

const daily = (spent: Record<string, string>): Dashboard['daily'] =>
  Array.from({ length: 31 }, (_, index) => {
    const date = `2026-12-${String(index + 1).padStart(2, '0')}`
    const amount = spent[date] ?? '0.00'
    return { date, amount, budgeted: amount, expected: String((index + 1) * 78.77) }
  })

export const makeDashboard = (fields: Partial<Dashboard> = {}): Dashboard => ({
  month: '2026-12',
  today: TODAY,
  is_current: true,
  net_spending: '1926.00',
  unbudgeted_spending: '35.00',
  available: '3000.00',
  budgeted_spending: '1715.80',
  left_to_spend: '1284.20',
  left_after_bills: '-391.79',
  expected_pace: '1811.80',
  pace_difference: '96.00',
  daily: daily({ '2026-12-01': '1450.00', '2026-12-22': '12.50' }),
  bills_due: [
    {
      series_id: 1,
      merchant: 'City Gym',
      expected_on: '2026-12-20',
      date: TODAY,
      amount: '-40.00',
      overdue: true,
    },
    {
      series_id: 2,
      merchant: 'Streamly',
      expected_on: '2026-12-28',
      date: '2026-12-28',
      amount: '-15.99',
      overdue: false,
    },
  ],
  changes: [
    {
      type: 'category_ahead',
      category_id: dining.id,
      category: dining.name,
      spent: '190.00',
      spent_last_month: '100.00',
      difference: '90.00',
    },
    {
      type: 'price_increase',
      series_id: 2,
      merchant: 'Streamly',
      old_amount: '-12.99',
      new_amount: '-15.99',
      date: '2026-12-10',
    },
    { type: 'to_review', count: 4 },
  ],
  closest_budgets: [overBudget, makeBudget()],
  cash_flow: [
    { month: '2026-11', income: '4200.00', spending: '2900.00', net: '1300.00' },
    { month: '2026-12', income: '4200.00', spending: '1926.00', net: '2274.00' },
  ],
  net_worth: '18250.75',
  net_worth_added: '0.00',
  net_worth_history: [
    { date: '2026-12-01', amount: '17000.00' },
    { date: TODAY, amount: '18250.75' },
  ],
  ...fields,
})

export const makeSeries = (fields: Partial<Series> = {}): Series => ({
  id: 2,
  merchant: 'Streamly',
  cadence: 'monthly',
  expected_amount: '-15.99',
  previous_amount: null,
  price_changed_on: null,
  last_date: '2026-11-28',
  next_date: '2026-12-28',
  status: 'active',
  dismissed: false,
  monthly_amount: '-15.99',
  is_new: false,
  manual: false,
  ...fields,
})

export const makeSpendingReport = (fields: Partial<SpendingReport> = {}): SpendingReport => ({
  months: ['2026-10', '2026-11', '2026-12'],
  rows: [
    {
      category: refTo(rent),
      amounts: ['1450.00', '1450.00', '1450.00'],
      total: '4350.00',
      average: '1450.00',
    },
    {
      category: refTo(groceries),
      amounts: ['410.00', '390.00', '358.00'],
      total: '1158.00',
      average: '400.00',
    },
    { category: null, amounts: ['0.00', '20.00', '0.00'], total: '20.00', average: '10.00' },
  ],
  spending: {
    category: null,
    amounts: ['1860.00', '1860.00', '1808.00'],
    total: '5528.00',
    average: '1860.00',
  },
  income: {
    category: null,
    amounts: ['4200.00', '4200.00', '4200.00'],
    total: '12600.00',
    average: '4200.00',
  },
  ...fields,
})

export const makeRule = (fields: Partial<Rule> = {}): Rule => ({
  id: 1,
  position: 1,
  field: 'merchant',
  match: 'contains',
  value: 'Blue Door',
  category_id: dining.id,
  ...fields,
})

export const makeBank = (fields: Partial<PlaidItem> = {}): PlaidItem => ({
  id: 7,
  institution_name: 'First Platypus Bank',
  status: 'active',
  readable: true,
  history_complete: true,
  last_synced_at: '2026-12-23T12:00:00Z',
  created_at: '2026-10-01T12:00:00Z',
  ...fields,
})

export const makeRun = (fields: Partial<SyncRun> = {}): SyncRun => ({
  id: 1,
  kind: 'plaid',
  plaid_item_id: 7,
  status: 'succeeded',
  started_at: '2026-12-23T12:00:00Z',
  finished_at: '2026-12-23T12:00:05Z',
  added: 3,
  modified: 1,
  removed: 0,
  error: null,
  ...fields,
})

const makeAssistantAccount = (
  provider: AssistantAccount['provider'],
  fields: Partial<AssistantAccount> = {},
): AssistantAccount => ({
  provider,
  connected: false,
  has_key: false,
  base_url: null,
  model: 'claude-sonnet-5-6',
  ...fields,
})

export const assistantSettings: AssistantSettings = {
  provider: 'anthropic',
  ready: true,
  key_is_temporary: false,
  custom_servers: ['http://localhost:11434/v1'],
  accounts: [
    makeAssistantAccount('anthropic', { connected: true, has_key: true }),
    makeAssistantAccount('openai', { model: null }),
    makeAssistantAccount('gemini', { model: null }),
    makeAssistantAccount('openrouter', { model: null }),
    makeAssistantAccount('custom', { model: null }),
  ],
  can_read_transactions: true,
  can_read_budgets: true,
  can_read_accounts: true,
  can_read_bills: true,
}
