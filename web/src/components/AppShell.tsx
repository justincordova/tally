import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Outlet } from '@tanstack/react-router'
import { DropdownMenu } from 'radix-ui'
import {
  CalendarClock,
  ChartNoAxesColumn,
  Ellipsis,
  Inbox,
  Landmark,
  List,
  LogOut,
  Moon,
  Sun,
  Tags,
  Target,
  type LucideIcon,
} from 'lucide-react'
import { plaidItemsQuery, reviewCountQuery } from '@/api/queries'
import { useLogout, useSession } from '@/api/session'
import { Logo } from '@/components/Logo'
import { NoticeBar } from '@/components/NoticeBar'
import { cn } from '@/lib/cn'
import { formatTime } from '@/lib/dates'
import { IS_STATIC_DEMO, REPO_URL } from '@/lib/demo'
import { currentTheme, saveTheme } from '@/lib/theme'

interface Page {
  to: '/' | '/review' | '/activity' | '/budgets' | '/recurring' | '/accounts' | '/categories'
  label: string
  icon: LucideIcon
}

const MAIN_PAGES: Page[] = [
  { to: '/', label: 'Overview', icon: ChartNoAxesColumn },
  { to: '/review', label: 'Review', icon: Inbox },
  { to: '/activity', label: 'Activity', icon: List },
  { to: '/budgets', label: 'Budgets', icon: Target },
]
const MORE_PAGES: Page[] = [
  { to: '/recurring', label: 'Recurring', icon: CalendarClock },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/categories', label: 'Categories', icon: Tags },
]

function useReviewCount(): number {
  return useQuery(reviewCountQuery).data?.count ?? 0
}

function useTheme() {
  const [theme, setTheme] = useState(currentTheme)
  const next = theme === 'dark' ? 'light' : 'dark'
  return {
    label: next === 'dark' ? 'Dark theme' : 'Light theme',
    Icon: next === 'dark' ? Moon : Sun,
    toggle: () => {
      saveTheme(next)
      setTheme(next)
    },
  }
}

const sideItem =
  'flex h-10 w-full items-center gap-3 rounded-md px-3 text-sm font-medium text-muted hover:bg-line/50 hover:text-ink'

function Sidebar() {
  const reviewCount = useReviewCount()
  const theme = useTheme()
  const logout = useLogout()
  return (
    <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-line px-3 py-5 md:flex">
      <Link to="/" className="mb-6 flex items-center gap-2.5 px-3 text-lg font-semibold">
        <Logo className="size-6 text-accent" />
        Tally
      </Link>
      <nav aria-label="Main" className="space-y-0.5">
        {[...MAIN_PAGES, ...MORE_PAGES].map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            activeOptions={{ exact: to === '/', includeSearch: false }}
            className={sideItem}
            activeProps={{ className: 'bg-line/60 text-ink' }}
          >
            <Icon className="size-4" aria-hidden />
            <span className="flex-1">{label}</span>
            {to === '/review' && reviewCount > 0 && (
              <span className="text-accent">
                {reviewCount}
                <span className="sr-only"> to review</span>
              </span>
            )}
          </Link>
        ))}
      </nav>
      <div className="mt-auto space-y-0.5">
        <button type="button" className={sideItem} onClick={theme.toggle}>
          <theme.Icon className="size-4" aria-hidden />
          {theme.label}
        </button>
        {!IS_STATIC_DEMO && (
          <button type="button" className={sideItem} onClick={() => logout.mutate()}>
            <LogOut className="size-4" aria-hidden />
            Log out
          </button>
        )}
      </div>
    </aside>
  )
}

const tab =
  'relative flex h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-muted'
const menuItem =
  'flex h-11 items-center gap-3 rounded px-3 text-sm outline-none data-[highlighted]:bg-line/60'

function BottomNav() {
  const reviewCount = useReviewCount()
  const theme = useTheme()
  const logout = useLogout()
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden"
    >
      {MAIN_PAGES.map(({ to, label, icon: Icon }) => (
        <Link
          key={to}
          to={to}
          activeOptions={{ exact: to === '/', includeSearch: false }}
          className={tab}
          activeProps={{ className: 'text-accent' }}
        >
          <Icon className="size-5" aria-hidden />
          {label}
          {to === '/review' && reviewCount > 0 && (
            <span className="absolute top-1 left-1/2 ml-2 min-w-4 rounded-full bg-accent px-1 text-center text-[0.6875rem] leading-4 text-on-accent">
              {reviewCount > 99 ? '99+' : reviewCount}
              <span className="sr-only"> to review</span>
            </span>
          )}
        </Link>
      ))}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className={tab}>
          <Ellipsis className="size-5" aria-hidden />
          More
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={8}
            collisionPadding={12}
            className="z-40 w-52 rounded-lg border border-line bg-surface p-1 shadow-lg"
          >
            {MORE_PAGES.map(({ to, label, icon: Icon }) => (
              <DropdownMenu.Item key={to} asChild>
                <Link to={to} className={menuItem}>
                  <Icon className="size-4 text-muted" aria-hidden />
                  {label}
                </Link>
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className="my-1 h-px bg-line" />
            <DropdownMenu.Item className={menuItem} onSelect={theme.toggle}>
              <theme.Icon className="size-4 text-muted" aria-hidden />
              {theme.label}
            </DropdownMenu.Item>
            {!IS_STATIC_DEMO && (
              <DropdownMenu.Item className={menuItem} onSelect={() => logout.mutate()}>
                <LogOut className="size-4 text-muted" aria-hidden />
                Log out
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </nav>
  )
}

function Banner({ children, warning }: { children: ReactNode; warning?: boolean }) {
  return (
    <div
      className={cn(
        'border-b border-line bg-surface px-5 py-2.5 text-sm md:px-10',
        warning && 'text-warning',
      )}
    >
      {children}
    </div>
  )
}

/** Tells the user when a bank has stopped updating, and where to fix it. */
function BankProblems() {
  const { data } = useQuery(plaidItemsQuery)
  const broken = data?.items.filter(
    (item) => item.status === 'login_required' || item.status === 'error',
  )
  return broken?.map((item) => (
    <Banner key={item.id} warning>
      {item.institution_name}{' '}
      {item.status === 'login_required' ? 'needs you to log in again' : "couldn't update"}.{' '}
      {item.last_synced_at
        ? `Last updated ${formatTime(item.last_synced_at)}.`
        : "It hasn't updated yet."}{' '}
      <Link to="/accounts" className="font-medium underline underline-offset-2">
        Fix it in Accounts
      </Link>
    </Banner>
  ))
}

export function AppShell() {
  const { mode } = useSession()
  return (
    <div className="flex min-h-dvh pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <a
        href="#content"
        onClick={(event) => {
          // The static build routes with the URL hash, so move focus without changing it.
          event.preventDefault()
          document.getElementById('content')?.focus()
        }}
        className="fixed top-2 left-2 z-70 -translate-y-20 rounded-md bg-accent px-4 py-2 text-on-accent focus:translate-y-0"
      >
        Skip to content
      </a>
      <Sidebar />
      <div className="min-w-0 flex-1 pb-24 md:pb-10">
        {IS_STATIC_DEMO ? (
          <Banner>
            You're browsing generated data, and changes are turned off.{' '}
            <a href={REPO_URL} className="font-medium text-accent underline underline-offset-2">
              Run Tally yourself
            </a>{' '}
            to use everything.
          </Banner>
        ) : (
          mode !== 'production' && (
            <Banner>
              {mode === 'demo'
                ? 'Demo mode: this data is generated, so change anything you like.'
                : "Sandbox mode: these are Plaid's test banks, not real accounts."}
            </Banner>
          )
        )}
        {mode !== 'demo' && <BankProblems />}
        <main
          id="content"
          tabIndex={-1}
          className="mx-auto max-w-5xl px-5 py-6 outline-none md:px-10 md:py-8"
        >
          <Outlet />
        </main>
      </div>
      <BottomNav />
      <NoticeBar />
    </div>
  )
}
