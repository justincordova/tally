import {
  createBrowserHistory,
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Link,
  type RouterHistory,
} from '@tanstack/react-router'
import { AppShell } from '@/components/AppShell'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { isMonth } from '@/lib/dates'
import { IS_STATIC_DEMO } from '@/lib/demo'
import { readActivitySearch } from '@/lib/filters'
import { readSection, type SettingsSection } from '@/lib/settings'

const root = createRootRoute({
  component: AppShell,
  notFoundComponent: () => (
    <>
      <PageHeader title="Page not found" />
      <Link to="/" className="text-accent underline underline-offset-2">
        Go to the overview
      </Link>
    </>
  ),
  errorComponent: ({ reset }) => (
    <main role="alert" className="grid min-h-dvh place-content-center justify-items-center gap-4">
      <p>Something went wrong on this page.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  ),
})

const readMonth = (search: Record<string, unknown>): { month?: string } =>
  isMonth(search.month) ? { month: search.month } : {}

const overview = createRoute({
  getParentRoute: () => root,
  path: '/',
  validateSearch: readMonth,
  component: lazyRouteComponent(() => import('@/pages/OverviewPage'), 'OverviewPage'),
})
const review = createRoute({
  getParentRoute: () => root,
  path: '/review',
  component: lazyRouteComponent(() => import('@/pages/ReviewPage'), 'ReviewPage'),
})
const activity = createRoute({
  getParentRoute: () => root,
  path: '/activity',
  validateSearch: readActivitySearch,
  component: lazyRouteComponent(() => import('@/pages/ActivityPage'), 'ActivityPage'),
})
const budgets = createRoute({
  getParentRoute: () => root,
  path: '/budgets',
  validateSearch: readMonth,
  component: lazyRouteComponent(() => import('@/pages/BudgetsPage'), 'BudgetsPage'),
})
const recurring = createRoute({
  getParentRoute: () => root,
  path: '/recurring',
  component: lazyRouteComponent(() => import('@/pages/RecurringPage'), 'RecurringPage'),
})
const accounts = createRoute({
  getParentRoute: () => root,
  path: '/accounts',
  component: lazyRouteComponent(() => import('@/pages/AccountsPage'), 'AccountsPage'),
})
const importCsv = createRoute({
  getParentRoute: () => root,
  path: '/accounts/$accountId/import',
  component: lazyRouteComponent(() => import('@/pages/ImportPage'), 'ImportPage'),
})
const categories = createRoute({
  getParentRoute: () => root,
  path: '/categories',
  component: lazyRouteComponent(() => import('@/pages/CategoriesPage'), 'CategoriesPage'),
})

const settings = createRoute({
  getParentRoute: () => root,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): { section?: SettingsSection } => {
    const section = readSection(search.section)
    return section ? { section } : {}
  },
  component: lazyRouteComponent(() => import('@/pages/SettingsPage'), 'SettingsPage'),
})

const routeTree = root.addChildren([
  overview,
  review,
  activity,
  budgets,
  recurring,
  accounts,
  importCsv,
  categories,
  settings,
])

export function createAppRouter(
  history: RouterHistory = IS_STATIC_DEMO ? createHashHistory() : createBrowserHistory(),
) {
  return createRouter({ routeTree, history, scrollRestoration: true })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
