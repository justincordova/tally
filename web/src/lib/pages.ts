import {
  CalendarClock,
  Inbox,
  Landmark,
  LayoutDashboard,
  ReceiptText,
  Settings,
  Tags,
  Target,
  type LucideIcon,
} from 'lucide-react'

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
  icon: LucideIcon
}

export const MAIN_PAGES: Page[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/review', label: 'Review', icon: Inbox },
  { to: '/activity', label: 'Activity', icon: ReceiptText },
  { to: '/budgets', label: 'Budgets', icon: Target },
]

export const MORE_PAGES: Page[] = [
  { to: '/recurring', label: 'Recurring', icon: CalendarClock },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/categories', label: 'Categories', icon: Tags },
  { to: '/settings', label: 'Settings', icon: Settings },
]
