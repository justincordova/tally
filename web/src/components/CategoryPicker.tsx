import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Popover } from 'radix-ui'
import { CaretDown, Check } from '@phosphor-icons/react'
import { categoriesQuery } from '@/api/queries'
import type { Category } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { cn } from '@/lib/cn'

interface CategoryPickerProps {
  /** The accessible name, such as "Category for Blue Door Coffee". */
  label: string
  value: number | null
  /** The value's name and icon, shown until the categories load. */
  current?: Pick<Category, 'id' | 'name' | 'icon'> | null
  onChange: (id: number | null) => void
  /** Adds a first choice that clears the category, using this text. */
  clearLabel?: string
  kind?: Category['kind']
  quiet?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Called instead of returning focus to the button. */
  onCloseFocus?: () => void
}

interface Option {
  id: number | null
  name: string
  group: string
  icon: string | null
}

/** Pick a category by typing part of its name. */
export function CategoryPicker(props: CategoryPickerProps) {
  const { label, value, onChange, current, clearLabel, kind, quiet, onCloseFocus } = props
  const { data: categories = [], isPending, error } = useQuery(categoriesQuery)
  const [ownOpen, setOwnOpen] = useState(false)
  const open = props.open ?? ownOpen
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const list = useRef<HTMLUListElement>(null)

  const selected =
    categories.find((category) => category.id === value) ??
    (current?.id === value ? current : undefined)
  const term = search.trim().toLowerCase()
  const options: Option[] = [
    ...(clearLabel ? [{ id: null, name: clearLabel, group: '', icon: null }] : []),
    ...categories.filter((category) => !kind || category.kind === kind),
  ].filter(({ name, group }) => `${name} ${group}`.toLowerCase().includes(term))

  function setOpen(next: boolean) {
    setSearch('')
    setActive(0)
    setOwnOpen(next)
    props.onOpenChange?.(next)
  }

  function choose(option: Option | undefined) {
    if (!option) return
    setOpen(false)
    if (option.id !== value) onChange(option.id)
  }

  function move(step: number) {
    const next = Math.min(Math.max(active + step, 0), options.length - 1)
    setActive(next)
    list.current?.children[next]?.scrollIntoView?.({ block: 'nearest' })
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') move(1)
    else if (event.key === 'ArrowUp') move(-1)
    else if (event.key === 'Enter') choose(options[active])
    else return
    event.preventDefault()
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        aria-label={`${label}: ${selected?.name ?? clearLabel ?? 'none chosen'}`}
        className={cn(
          'flex h-9.5 w-full min-w-0 items-center gap-2 rounded-md px-3 text-left text-sm transition-colors duration-150 pointer-coarse:h-11',
          quiet ? 'hover:bg-raised' : 'border border-field bg-surface hover:bg-raised',
        )}
      >
        <CategoryIcon icon={selected?.icon ?? null} />
        <span className={cn('flex-1 truncate', !selected && 'text-muted')}>
          {selected?.name ?? clearLabel ?? 'Choose a category'}
        </span>
        <CaretDown className="size-4 shrink-0 text-muted" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={12}
          aria-label={label}
          onCloseAutoFocus={(event) => {
            if (!onCloseFocus) return
            event.preventDefault()
            onCloseFocus()
          }}
          className="z-60 w-64 origin-(--radix-popover-content-transform-origin) rounded-xl border border-control bg-surface shadow-pop data-[state=closed]:animate-pop-out"
        >
          <input
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
            aria-label="Search categories"
            placeholder="Search categories"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
            className="h-11 w-full border-b border-line bg-transparent px-3 text-base outline-none placeholder:text-muted sm:text-sm"
          />
          <ul ref={list} id={listId} role="listbox" className="max-h-72 overflow-y-auto p-1.5">
            {options.map((option, index) => (
              <li
                key={option.id ?? 'clear'}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={option.id === value}
                onPointerMove={() => setActive(index)}
                onClick={() => choose(option)}
                className={cn(
                  'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm',
                  index === active && 'bg-raised',
                )}
              >
                <CategoryIcon icon={option.icon} />
                <span className="flex-1 truncate">{option.name}</span>
                {option.id === value && <Check className="size-4 text-accent" aria-hidden />}
              </li>
            ))}
          </ul>
          {options.length === 0 && (
            <p role="status" className="px-3 pb-3 text-sm text-muted">
              {isPending
                ? 'Loading categories'
                : error && categories.length === 0
                  ? `Categories couldn't load. ${error.message}`
                  : `No category matches "${search}".`}
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
