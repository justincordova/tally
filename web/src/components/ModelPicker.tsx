import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Popover } from 'radix-ui'
import { CaretDown, Check } from '@phosphor-icons/react'
import { assistantModelsQuery } from '@/api/assistant'
import type { AssistantProvider } from '@/api/types'
import { PopoverContent } from '@/components/ui/popover'
import { cn } from '@/lib/cn'

interface ModelPickerProps {
  provider: AssistantProvider
  value: string | null
  onChange: (model: string) => void
}

/** Pick one of the provider's models, or type the name of one it doesn't list. */
export function ModelPicker({ provider, value, onChange }: ModelPickerProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const {
    data: models = [],
    isPending,
    error,
  } = useQuery({
    ...assistantModelsQuery(provider),
    enabled: open,
  })
  const listId = useId()
  const list = useRef<HTMLUListElement>(null)

  const term = search.trim()
  const matches = models.filter((model) => model.toLowerCase().includes(term.toLowerCase()))
  const options = !term || isPending || models.includes(term) ? matches : [...matches, term]

  function toggle(next: boolean) {
    setSearch('')
    setActive(0)
    setOpen(next)
  }

  function choose(model: string | undefined) {
    if (!model) return
    toggle(false)
    if (model !== value) onChange(model)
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
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger
        type="button"
        aria-label={`Model: ${value ?? 'none chosen'}`}
        className="flex h-9.5 w-full min-w-0 items-center gap-2 rounded-md border border-field bg-surface px-3 text-left text-sm transition-colors duration-150 hover:bg-raised sm:w-72 pointer-coarse:h-11"
      >
        <span className={cn('flex-1 truncate', !value && 'text-muted')}>
          {value ?? 'Choose a model'}
        </span>
        <CaretDown className="size-4 shrink-0 text-muted" aria-hidden />
      </Popover.Trigger>
      <PopoverContent align="end" aria-label="Model" className="w-80 max-w-[calc(100vw-1.5rem)]">
        <input
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
          aria-label="Search models"
          placeholder="Search models"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          className="h-11 w-full border-b border-line bg-transparent px-3 text-base outline-none placeholder:text-muted sm:text-sm"
        />
        <ul ref={list} id={listId} role="listbox" className="max-h-72 overflow-y-auto p-1.5">
          {options.map((model, index) => (
            <li
              key={model}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={model === value}
              onPointerMove={() => setActive(index)}
              onClick={() => choose(model)}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm',
                index === active && 'bg-raised',
              )}
            >
              <span className="min-w-0 flex-1 break-words">
                {models.includes(model) ? model : `Use "${model}"`}
              </span>
              {model === value && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
            </li>
          ))}
        </ul>
        {(isPending || error || options.length === 0) && (
          <p role="status" className="px-3 pb-3 text-sm text-muted">
            {isPending
              ? 'Loading models'
              : error
                ? `${error.message} You can still type a model's name.`
                : "No models found. You can type a model's name."}
          </p>
        )}
      </PopoverContent>
    </Popover.Root>
  )
}
