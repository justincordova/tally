import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check } from '@phosphor-icons/react'
import { dropdownOption } from '@/components/ui/dropdown'
import { cn } from '@/lib/cn'

interface SearchListProps<T> {
  /** Names the search box, such as "Search categories". */
  label: string
  find: (term: string) => T[]
  optionKey: (option: T) => string | number
  isSelected: (option: T) => boolean
  children: (option: T) => ReactNode
  /** What to say under the list, given the search and how many options it found. */
  status: (term: string, count: number) => ReactNode
  onChoose: (option: T) => void
}

/** A search box over a list of options, for use inside a `PopoverContent`. */
export function SearchList<T>(props: SearchListProps<T>) {
  const { label, find, optionKey, isSelected, children, status, onChoose } = props
  const [search, setSearch] = useState('')
  // Starts on the current choice, so opening the list and pressing Enter changes nothing.
  // Null means nobody has moved yet, because the options can arrive after the list opens.
  const [moved, setActive] = useState<number | null>(null)
  const listId = useId()
  const list = useRef<HTMLUListElement>(null)
  const term = search.trim()
  const options = find(term)
  const selected = options.findIndex(isSelected)
  const active = moved ?? Math.max(0, selected)
  const message = status(term, options.length)

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'center' })
  }, [selected])

  function move(step: number) {
    const next = Math.max(0, Math.min(active + step, options.length - 1))
    setActive(next)
    list.current?.children[next]?.scrollIntoView?.({ block: 'nearest' })
  }

  function onKeyDown(event: KeyboardEvent) {
    const option = options[active]
    if (event.key === 'ArrowDown') move(1)
    else if (event.key === 'ArrowUp') move(-1)
    else if (event.key === 'Enter') {
      if (option !== undefined) onChoose(option)
    } else return
    event.preventDefault()
  }

  return (
    <>
      <input
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
        aria-label={label}
        placeholder={label}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value)
          setActive(0)
        }}
        onKeyDown={onKeyDown}
        className="h-11 w-full border-b border-line bg-transparent px-3 text-base outline-none placeholder:text-muted pointer-fine:text-sm"
      />
      <ul ref={list} id={listId} role="listbox" className="max-h-72 overflow-y-auto p-1.5">
        {options.map((option, index) => (
          <li
            key={optionKey(option)}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={isSelected(option)}
            onPointerMove={() => setActive(index)}
            onClick={() => onChoose(option)}
            className={cn(
              dropdownOption,
              index === active && 'bg-raised',
              isSelected(option) && 'font-medium',
            )}
          >
            {children(option)}
            {isSelected(option) && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
          </li>
        ))}
      </ul>
      {message && (
        <p role="status" className="px-3 pb-3 text-sm text-muted">
          {message}
        </p>
      )}
    </>
  )
}
