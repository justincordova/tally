import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChartBar, Bank, MagnifyingGlass, Plus, Tag } from '@phosphor-icons/react'
import { accountsQuery, categoriesQuery } from '@/api/queries'
import { AssistantIcon, type PageIcon } from '@/components/PageIcons'
import { Dialog as Radix } from 'radix-ui'
import { takesOwnTransactions } from '@/lib/account-types'
import { cn } from '@/lib/cn'
import { IS_STATIC_DEMO } from '@/lib/demo'
import { skipMotion } from '@/lib/motion'
import { MAIN_PAGES, MORE_PAGES, SETTINGS_PAGE } from '@/lib/pages'

/** Enough to find one by name without burying the search below them. */
const MOST_MATCHES = 4

const SPENDING = 'Spending by month'

interface Command {
  label: string
  /** Says what the label is when that isn't obvious. */
  kind?: string
  icon: PageIcon
  run: () => void
  /** Opens another page, so focus belongs there afterward. */
  leaves?: boolean
}

/** Jump anywhere from the keyboard. It opens many times a day, so it never animates. */
export function CommandMenu({
  open,
  onClose,
  onAsk,
}: {
  open: boolean
  onClose: () => void
  onAsk: (question: string) => void
}) {
  // Radix only returns focus to its own trigger, and this menu opens from the keyboard.
  const opener = useRef<Element | null>(null)
  return (
    <Radix.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-70 bg-black/40" />
        <Radix.Content
          aria-describedby={undefined}
          onOpenAutoFocus={() => (opener.current = document.activeElement)}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (opener.current instanceof HTMLElement) opener.current.focus()
            else if (document.activeElement === document.body) {
              document.getElementById('content')?.focus({ preventScroll: true })
            }
          }}
          className="fixed inset-x-4 top-[12dvh] z-70 mx-auto max-w-lg overflow-hidden rounded-2xl border border-control bg-surface shadow-pop outline-none"
        >
          <Radix.Title className="sr-only">Search and commands</Radix.Title>
          <Commands onClose={onClose} onLeave={() => (opener.current = null)} onAsk={onAsk} />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}

interface CommandsProps {
  onClose: () => void
  onLeave: () => void
  onAsk: (question: string) => void
}

function Commands({ onClose, onLeave, onAsk }: CommandsProps) {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const listId = useId()
  const term = text.trim()
  const { data: categories = [] } = useQuery(categoriesQuery)
  const { data: accounts = [] } = useQuery(accountsQuery)

  const matches = (name: string) => name.toLowerCase().includes(term.toLowerCase())
  const commands: Command[] = [...MAIN_PAGES, ...MORE_PAGES, SETTINGS_PAGE]
    .filter(({ label }) => matches(label))
    .map(({ to, label, icon }) => ({
      label,
      icon,
      leaves: true,
      run: () => void navigate({ to }),
    }))
  if (matches(SPENDING)) {
    commands.push({
      label: SPENDING,
      icon: ChartBar,
      leaves: true,
      run: () => void navigate({ to: '/spending' }),
    })
  }
  if (term.length > 1) {
    for (const { id, name } of categories
      .filter(({ name }) => matches(name))
      .slice(0, MOST_MATCHES)) {
      commands.push({
        label: name,
        kind: 'Category',
        icon: Tag,
        leaves: true,
        run: () => void navigate({ to: '/activity', search: { category: id } }),
      })
    }
    const visible = accounts.filter(({ name, hidden }) => !hidden && matches(name))
    for (const { id, name } of visible.slice(0, MOST_MATCHES)) {
      commands.push({
        label: name,
        kind: 'Account',
        icon: Bank,
        leaves: true,
        run: () => void navigate({ to: '/activity', search: { account: id } }),
      })
    }
  }
  if (term) {
    commands.push({
      label: `Search activity for "${term}"`,
      icon: MagnifyingGlass,
      leaves: true,
      run: () => void navigate({ to: '/activity', search: { q: term } }),
    })
  }
  if (!IS_STATIC_DEMO && accounts.some(takesOwnTransactions) && matches('Add a transaction')) {
    commands.push({
      label: 'Add a transaction',
      icon: Plus,
      leaves: true,
      run: () => void navigate({ to: '/activity', search: { add: true } }),
    })
  }
  if (!IS_STATIC_DEMO) {
    commands.push({
      label: term ? `Ask Tally "${term}"` : 'Ask Tally',
      icon: AssistantIcon,
      leaves: true,
      run: () => onAsk(term),
    })
  }

  function run(command: Command | undefined) {
    if (!command) return
    if (command.leaves) onLeave()
    onClose()
    command.run()
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (event.key === 'Enter') {
      skipMotion()
      run(commands[active])
    } else if (step) {
      const next = (active + step + commands.length) % commands.length
      setActive(next)
      list.current?.children[next]?.scrollIntoView?.({ block: 'nearest' })
    } else return
    event.preventDefault()
  }

  return (
    <>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <MagnifyingGlass className="size-4 shrink-0 text-muted" aria-hidden />
        <input
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={`${listId}-${active}`}
          aria-label="Search transactions or go to a page"
          placeholder="Search transactions or go to a page"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          className="h-13 w-full bg-transparent text-base outline-none placeholder:text-muted"
        />
      </div>
      <ul
        ref={list}
        id={listId}
        role="listbox"
        className="max-h-[min(20rem,50dvh)] overflow-y-auto p-1.5"
      >
        {commands.map((command, index) => (
          <li
            key={`${index}-${command.label}`}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            onPointerMove={() => setActive(index)}
            onClick={() => run(command)}
            className={cn(
              'flex h-10 pointer-coarse:h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm',
              index === active && 'bg-raised',
            )}
          >
            <command.icon className="size-4 shrink-0 text-muted" aria-hidden />
            <span className="flex-1 truncate">{command.label}</span>{' '}
            {command.kind && <span className="text-muted">{command.kind}</span>}
          </li>
        ))}
      </ul>
    </>
  )
}
