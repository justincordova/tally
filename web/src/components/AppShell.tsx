import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, useLocation, useRouterState } from '@tanstack/react-router'
import {
  CaretUpDown,
  DotsThree,
  Flask,
  MagnifyingGlass,
  SidebarSimple,
} from '@phosphor-icons/react'
import { lastBackupQuery, plaidItemsQuery, reviewCountQuery } from '@/api/queries'
import { useSession } from '@/api/session'
import { Avatar } from '@/components/Avatar'
import { CommandMenu } from '@/components/CommandMenu'
import { Logo } from '@/components/Logo'
import { NoticeBar } from '@/components/NoticeBar'
import { AssistantIcon } from '@/components/PageIcons'
import { ProfileMenu } from '@/components/ProfileMenu'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { backupProblem } from '@/lib/backups'
import { cn } from '@/lib/cn'
import { formatTime } from '@/lib/dates'
import { IS_STATIC_DEMO, REPO_URL } from '@/lib/demo'
import { skipMotion } from '@/lib/motion'
import { undoFromNotice } from '@/lib/notice'
import { MAIN_PAGES, MORE_PAGES, type Page } from '@/lib/pages'
import { IS_MAC, shortcutLabel } from '@/lib/platform'
import { toggleSidebar, useSidebarFolded } from '@/lib/preferences'

// Written out in full here, so that the bundler can leave the unused branch out of the build.
const Assistant =
  import.meta.env.VITE_STATIC_DEMO === 'true'
    ? () => null
    : lazy(() => import('@/components/assistant/Assistant'))

function useReviewCount(): number {
  return useQuery(reviewCountQuery).data?.count ?? 0
}

function useShortcuts(searching: boolean, setSearching: (open: boolean) => void) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat || event.altKey) return
      const command = event.metaKey || event.ctrlKey
      if (command && event.key.toLowerCase() === 'k') {
        // On a Mac, Ctrl+K deletes to the end of the line, so leave that alone.
        if (event.shiftKey || (IS_MAC && !event.metaKey)) return
        event.preventDefault()
        // Leaving an open dialog this way would lose what was typed in it.
        if (searching || !document.querySelector('[role="dialog"]')) setSearching(!searching)
        return
      }
      if (command && !event.shiftKey && event.key.toLowerCase() === 'z') {
        // In a text box this undoes typing instead.
        const typing = event.target instanceof Element && event.target.closest('input, textarea')
        if (!typing && undoFromNotice()) event.preventDefault()
        return
      }
      const busy =
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [role="dialog"], [role="menu"]')
      if (event.key === '[' && !command && !busy) {
        skipMotion()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [searching, setSearching])
}

/** Labels stay where they are and fade as the sidebar's edge passes over them. */
const labelFade = (folded: boolean) =>
  cn(
    'min-w-0 truncate transition-opacity ease-(--ease-out)',
    folded ? 'opacity-0 duration-120' : 'opacity-100 delay-60 duration-200',
  )

const sideItem =
  'flex h-9 w-full shrink-0 items-center gap-2.5 overflow-hidden rounded-md px-2.5 text-sm font-medium text-muted transition-colors duration-150 hover:bg-raised active:bg-raised hover:text-ink pointer-coarse:h-11 data-[status=active]:bg-raised data-[status=active]:font-semibold data-[status=active]:text-ink! data-[status=active]:[&_svg]:stroke-[2.3] data-[status=active]:[&_svg]:text-accent'

function SideLink({ page, folded, badge }: { page: Page; folded: boolean; badge?: number }) {
  const { to, label, icon: Icon } = page
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === '/', includeSearch: false }}
      title={folded ? label : undefined}
      className={cn(sideItem, 'relative')}
    >
      <Icon className="size-[1.125rem] shrink-0" aria-hidden />
      <span className={cn('flex-1', labelFade(folded))}>{label}</span>
      {badge ? (
        <>
          <span className={cn('figures text-xs', labelFade(folded))}>
            {badge}
            <span className="sr-only"> to review</span>
          </span>
          <span
            aria-hidden
            className={cn(
              'absolute top-1.5 left-6 size-2 rounded-full bg-accent ring-2 ring-canvas transition-opacity duration-200',
              !folded && 'opacity-0',
            )}
          />
        </>
      ) : null}
    </Link>
  )
}

interface BarProps {
  onSearch: () => void
  onAsk: () => void
}

function Sidebar({ onSearch, onAsk }: BarProps) {
  const reviewCount = useReviewCount()
  const folded = useSidebarFolded()
  const { name, email } = useSession()
  return (
    <aside className="fixed inset-y-0 left-0 z-30 flex w-(--side) flex-col overflow-x-hidden overflow-y-auto border-r border-line px-3 py-4 transition-[width] duration-280 ease-(--ease-out) max-lg:hidden">
      <div
        className={cn(
          'relative mb-4 shrink-0 transition-[height] duration-280 ease-(--ease-out)',
          folded ? 'h-17' : 'h-8',
        )}
      >
        <Link to="/" className="flex h-8 items-center gap-2.5 rounded-md pl-1.5" aria-label="Tally">
          <Logo className="size-7 shrink-0 text-accent" />
          <span
            className={cn(
              'font-display text-xl font-semibold tracking-[-0.02em]',
              labelFade(folded),
            )}
          >
            Tally
          </span>
        </Link>
        <button
          type="button"
          onClick={toggleSidebar}
          aria-expanded={!folded}
          aria-label={folded ? 'Unfold the sidebar' : 'Fold the sidebar'}
          title={`${folded ? 'Unfold' : 'Fold'} the sidebar ( [ )`}
          className={cn(
            'absolute top-0 right-[3px] grid size-8 place-items-center rounded-md text-muted transition-[translate,background-color,color] duration-280 ease-(--ease-out) hover:bg-raised active:bg-raised hover:text-ink',
            folded && 'translate-y-9',
          )}
        >
          <SidebarSimple className="size-[1.125rem]" aria-hidden />
        </button>
      </div>
      <button
        type="button"
        onClick={onSearch}
        aria-label="Search"
        title={folded ? 'Search' : undefined}
        className={cn(sideItem, 'mb-3 border border-line bg-surface px-[9px]')}
      >
        <MagnifyingGlass className="size-[1.125rem] shrink-0" aria-hidden />
        <span className={cn('flex-1 text-left font-normal', labelFade(folded))}>Search</span>
        <span className={labelFade(folded)} aria-hidden>
          <Kbd>{shortcutLabel('K')}</Kbd>
        </span>
      </button>
      <nav aria-label="Main" className="flex flex-col gap-0.5">
        {MAIN_PAGES.map((page) => (
          <SideLink
            key={page.to}
            page={page}
            folded={folded}
            badge={page.to === '/review' ? reviewCount : undefined}
          />
        ))}
        {!IS_STATIC_DEMO && (
          <button
            type="button"
            title={folded ? 'Ask Tally' : undefined}
            aria-haspopup="dialog"
            className={sideItem}
            onClick={onAsk}
          >
            <AssistantIcon className="size-[1.125rem] shrink-0" aria-hidden />
            <span className={cn('flex-1 text-left', labelFade(folded))}>Ask Tally</span>
          </button>
        )}
        <hr className="mx-2 my-2.5" />
        {MORE_PAGES.map((page) => (
          <SideLink key={page.to} page={page} folded={folded} />
        ))}
      </nav>
      <div className="mt-auto space-y-2 pt-4">
        <DataNote folded={folded} />
        <ProfileMenu>
          <button
            type="button"
            aria-label={`${name || email}, your account`}
            className="flex h-11 w-full items-center gap-2.5 overflow-hidden rounded-lg px-[3px] text-left text-sm transition-colors duration-150 hover:bg-raised active:bg-raised data-[state=open]:bg-raised"
          >
            <Avatar name={name} />
            <span className={cn('flex-1 font-medium', labelFade(folded))}>{name || email}</span>
            <CaretUpDown
              className={cn('mr-2 size-4 shrink-0 text-muted', labelFade(folded))}
              aria-hidden
            />
          </button>
        </ProfileMenu>
      </div>
    </aside>
  )
}

/** Says when the numbers on screen aren't the reader's own. */
function DataNote({ folded }: { folded?: boolean }) {
  const { mode } = useSession()
  if (mode === 'production') return null
  const isDemo = IS_STATIC_DEMO || mode === 'demo'
  const label = isDemo ? 'Demo data' : 'Sandbox'
  const detail = IS_STATIC_DEMO
    ? "This data is generated, and changes can't be saved here."
    : isDemo
      ? 'This data is generated, so change anything you like.'
      : "These are Plaid's test banks, not real accounts."
  const pill = 'rounded-md bg-warning/10 text-xs font-medium text-warning'
  if (folded === undefined) {
    return IS_STATIC_DEMO ? (
      <a href={REPO_URL} className={cn(pill, 'px-2 py-1.5 underline underline-offset-2')}>
        Demo, run it yourself
      </a>
    ) : (
      <span className={cn(pill, 'px-2 py-1 whitespace-nowrap')} title={detail}>
        {label}
      </span>
    )
  }
  const className = cn(pill, 'flex gap-2.5 overflow-hidden px-2.5 py-2')
  const content = (
    <>
      <Flask className="size-[1.125rem] shrink-0" aria-hidden />
      <span className={cn('whitespace-nowrap', labelFade(folded))}>
        {IS_STATIC_DEMO ? 'Demo, run it yourself' : label}
        <span className="sr-only">. {detail}</span>
      </span>
    </>
  )
  return IS_STATIC_DEMO ? (
    <a href={REPO_URL} title={detail} className={cn(className, 'hover:bg-warning/20')}>
      {content}
    </a>
  ) : (
    <div title={detail} className={className}>
      {content}
    </div>
  )
}

function TopBar({ onSearch, onAsk }: BarProps) {
  const { name } = useSession()
  return (
    <header className="sticky top-0 z-30 flex h-[calc(3.25rem+env(safe-area-inset-top))] items-center gap-2 bg-canvas/85 pt-[env(safe-area-inset-top)] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] backdrop-blur-xl lg:hidden">
      <Link
        to="/"
        className="mr-auto flex items-center gap-2 font-display text-xl font-semibold tracking-tight"
      >
        <Logo className="size-6 text-accent" />
        Tally
      </Link>
      <DataNote />
      <Button variant="ghost" size="icon" aria-label="Search" onClick={onSearch}>
        <MagnifyingGlass />
      </Button>
      {!IS_STATIC_DEMO && (
        <Button variant="ghost" size="icon" aria-label="Ask Tally" onClick={onAsk}>
          <AssistantIcon className="size-5" />
        </Button>
      )}
      <ProfileMenu align="end">
        <button type="button" aria-label="Your account" className="rounded-lg p-1 active:bg-raised">
          <Avatar name={name} />
        </button>
      </ProfileMenu>
    </header>
  )
}

const tab =
  'relative flex flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] leading-none font-medium text-muted transition-colors duration-150 active:text-ink data-[status=active]:text-accent!'

function BottomNav() {
  const reviewCount = useReviewCount()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const inMore = MORE_PAGES.some(({ to }) => pathname.startsWith(to))
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex h-(--dock) border-t border-line bg-surface/90 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] backdrop-blur-xl lg:hidden"
    >
      {MAIN_PAGES.map(({ to, label, icon: Icon }) => (
        <Link
          key={to}
          to={to}
          activeOptions={{ exact: to === '/', includeSearch: false }}
          className={tab}
        >
          <Icon className="size-[1.375rem]" aria-hidden />
          {label}
          {to === '/review' && reviewCount > 0 && (
            <span className="figures absolute top-1.5 left-1/2 ml-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] leading-4 text-on-accent">
              {reviewCount > 99 ? '99+' : reviewCount}
              <span className="sr-only"> to review</span>
            </span>
          )}
        </Link>
      ))}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(tab, inMore && 'text-accent')}
        onClick={() => setOpen(true)}
      >
        <DotsThree className="size-[1.375rem]" aria-hidden />
        More
      </button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} title="More">
          <ul className="-mx-2">
            {MORE_PAGES.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link
                  to={to}
                  onClick={() => setOpen(false)}
                  className="flex h-13 items-center gap-3.5 rounded-lg px-3 font-medium active:bg-raised"
                >
                  <Icon className="size-5 text-accent" aria-hidden />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </nav>
  )
}

function Alert({ children }: { children: ReactNode }) {
  return <p className="mb-4 text-sm text-warning">{children}</p>
}

/** Tells the user when a bank has stopped updating, and where to fix it. */
function BankProblems() {
  const { data } = useQuery(plaidItemsQuery)
  const pathname = useLocation({ select: (location) => location.pathname })
  // Accounts says it beside the bank itself.
  if (pathname === '/accounts') return null
  const broken = data?.items.filter(
    (item) => item.status === 'login_required' || item.status === 'error',
  )
  return broken?.map((item) => (
    <Alert key={item.id}>
      {item.institution_name}{' '}
      {item.status === 'login_required' ? 'needs you to log in again' : "couldn't update"}.{' '}
      {item.last_synced_at
        ? `Last updated ${formatTime(item.last_synced_at)}.`
        : "It hasn't updated yet."}{' '}
      {item.status === 'error' && 'Tally will try again. '}
      <Link to="/accounts" className="font-medium underline underline-offset-2">
        {item.status === 'login_required' ? 'Fix it in Accounts' : 'See Accounts'}
      </Link>
    </Alert>
  ))
}

function BackupProblem() {
  const { data } = useQuery({ ...lastBackupQuery, refetchInterval: 60 * 60_000 })
  const problem = backupProblem(data ?? null)
  if (!problem) return null
  return (
    <Alert>
      {problem}{' '}
      <Link
        to="/settings"
        search={{ section: 'data' }}
        className="font-medium underline underline-offset-2"
      >
        See Backups
      </Link>
    </Alert>
  )
}

export function AppShell() {
  const { mode } = useSession()
  // The page on screen, which changes later than the address while a new page loads.
  const page = useRouterState({ select: ({ matches }) => matches.at(-1)?.pathname })
  const [searching, setSearching] = useState(false)
  // Stays mounted after its first use, so closing the panel keeps the conversation.
  const [assistant, setAssistant] = useState<{ open: boolean; question: string } | null>(null)
  const ask = (question = '') => setAssistant({ open: true, question })
  useShortcuts(searching, setSearching)

  // A link inside a page is gone once the next page shows, and focus would be lost with it.
  const shownPage = useRef(page)
  useEffect(() => {
    if (shownPage.current === page) return
    shownPage.current = page
    if (document.activeElement === document.body) {
      document.getElementById('content')?.focus({ preventScroll: true })
    }
  }, [page])

  return (
    <div className="min-h-dvh pb-[calc(var(--dock)+1.5rem)] pl-(--side) transition-[padding-left] duration-280 ease-(--ease-out)">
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
      <Sidebar onSearch={() => setSearching(true)} onAsk={() => ask()} />
      <TopBar onSearch={() => setSearching(true)} onAsk={() => ask()} />
      <main
        id="content"
        tabIndex={-1}
        className="mx-auto max-w-[76rem] pt-4 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] outline-none lg:px-8 lg:pt-8"
      >
        {mode !== 'demo' && (
          <>
            <BankProblems />
            <BackupProblem />
          </>
        )}
        <div key={page} className="animate-page">
          <Outlet />
        </div>
      </main>
      <BottomNav />
      <NoticeBar />
      <CommandMenu open={searching} onClose={() => setSearching(false)} onAsk={ask} />
      {assistant && (
        <Suspense>
          <Assistant {...assistant} onClose={() => setAssistant({ open: false, question: '' })} />
        </Suspense>
      )}
    </div>
  )
}
