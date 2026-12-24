import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus } from '@phosphor-icons/react'
import { Popover } from 'radix-ui'
import { categoriesQuery } from '@/api/queries'
import type { Category } from '@/api/types'
import { EditCategory } from '@/components/categories/EditCategory'
import { CategoryIcon } from '@/components/CategoryIcon'
import { DropdownCaret, dropdownBorder, dropdownTrigger } from '@/components/ui/dropdown'
import { PopoverContent } from '@/components/ui/popover'
import { SearchList } from '@/components/ui/search-list'
import { cn } from '@/lib/cn'
import { IS_STATIC_DEMO } from '@/lib/demo'

interface CategoryPickerProps {
  /** The accessible name, such as "Category for Blue Door Coffee". */
  label: string
  value: number | null
  /** The value's name and icon, shown until the categories load. */
  current?: Pick<Category, 'id' | 'name' | 'icon'> | null
  onChange: (id: number | null) => void
  /** Adds a first choice that clears the category, using this text. */
  clearLabel?: string
  /** A category that can't be chosen. */
  without?: number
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
  /** Creates a category with this name instead of choosing one. */
  isNew?: boolean
}

/** Pick a category by typing part of its name. */
export function CategoryPicker(props: CategoryPickerProps) {
  const { label, value, onChange, current, clearLabel, without, quiet, onCloseFocus } = props
  const { data: categories = [], isPending, error } = useQuery(categoriesQuery)
  const [ownOpen, setOwnOpen] = useState(false)
  const [newName, setNewName] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const open = props.open ?? ownOpen

  const selected =
    categories.find((category) => category.id === value) ??
    (current?.id === value ? current : undefined)
  const options: Option[] = [
    ...(clearLabel ? [{ id: null, name: clearLabel, group: '', icon: null }] : []),
    ...categories.filter(({ id }) => id !== without),
  ]

  function find(term: string) {
    const wanted = term.toLowerCase()
    const found: Option[] = options.filter(({ name, group }) =>
      `${name} ${group}`.toLowerCase().includes(wanted),
    )
    const exists = categories.some(({ name }) => name.toLowerCase() === wanted)
    const canAdd = !IS_STATIC_DEMO && without === undefined && categories.length > 0
    if (term && !exists && canAdd) {
      found.push({ id: null, name: term, group: '', icon: null, isNew: true })
    }
    return found
  }

  function setOpen(next: boolean) {
    setOwnOpen(next)
    props.onOpenChange?.(next)
  }

  function choose(option: Option) {
    setOpen(false)
    if (option.isNew) setNewName(option.name)
    else if (option.id !== value) onChange(option.id)
  }

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          ref={trigger}
          type="button"
          aria-label={`${label}: ${selected?.name ?? clearLabel ?? 'Choose a category'}`}
          className={cn(
            dropdownTrigger,
            quiet ? 'enabled:hover:bg-raised active:bg-raised' : dropdownBorder,
          )}
        >
          <CategoryIcon icon={selected?.icon ?? null} />
          <span className={cn('flex-1 truncate', !selected && 'text-muted')}>
            {selected?.name ?? clearLabel ?? 'Choose a category'}
          </span>
          <DropdownCaret />
        </Popover.Trigger>
        <PopoverContent
          align="start"
          aria-label={label}
          onCloseAutoFocus={(event) => {
            // The dialog for a new category has just taken focus, and has to keep it.
            if (newName !== null) return event.preventDefault()
            if (!onCloseFocus) return
            event.preventDefault()
            onCloseFocus()
          }}
          className="w-64"
        >
          <SearchList
            label="Search categories"
            find={find}
            optionKey={(option) => option.id ?? (option.isNew ? 'new' : 'clear')}
            isSelected={(option) => !option.isNew && option.id === value}
            onChoose={choose}
            status={(term, count) => {
              if (count > 0) return null
              if (isPending) return 'Loading categories'
              if (error && categories.length === 0)
                return `Categories couldn't load. ${error.message}`
              return `No category matches "${term}".`
            }}
          >
            {(option) => (
              <>
                {option.isNew ? (
                  <Plus className="size-4 shrink-0 text-muted" aria-hidden />
                ) : (
                  <CategoryIcon icon={option.icon} />
                )}
                <span className="flex-1 truncate">
                  {option.isNew ? `Add "${option.name}"` : option.name}
                </span>
              </>
            )}
          </SearchList>
        </PopoverContent>
      </Popover.Root>
      {newName !== null && (
        <EditCategory
          category={null}
          initialName={newName}
          categories={categories}
          onClose={() => setNewName(null)}
          onSaved={({ id }) => onChange(id)}
          onCloseFocus={onCloseFocus ?? (() => trigger.current?.focus())}
        />
      )}
    </>
  )
}
