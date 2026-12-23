import {
  AccountsIcon,
  ActivityIcon,
  BudgetsIcon,
  CategoriesIcon,
  OverviewIcon,
  RecurringIcon,
  ReviewIcon,
  SettingsIcon,
  type PageIcon,
} from '@/components/PageIcons'

export interface Page {
  to:
    | '/'
    | '/review'
    | '/activity'
    | '/budgets'
    | '/recurring'
    | '/accounts'
    | '/categories'
    | '/settings'
  label: string
  icon: PageIcon
}

export const MAIN_PAGES: Page[] = [
  { to: '/', label: 'Overview', icon: OverviewIcon },
  { to: '/review', label: 'Review', icon: ReviewIcon },
  { to: '/activity', label: 'Activity', icon: ActivityIcon },
  { to: '/budgets', label: 'Budgets', icon: BudgetsIcon },
]

export const MORE_PAGES: Page[] = [
  { to: '/recurring', label: 'Recurring', icon: RecurringIcon },
  { to: '/accounts', label: 'Accounts', icon: AccountsIcon },
  { to: '/categories', label: 'Categories', icon: CategoriesIcon },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
]
