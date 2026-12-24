import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Popover } from 'radix-ui'
import { categoriesQuery } from '@/api/queries'
import type { Category } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { DropdownCaret, dropdownBorder, dropdownTrigger } from '@/components/ui/dropdown'
import { PopoverContent } from '@/components/ui/popover'
import { SearchList } from '@/components/ui/search-list'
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
}

/** Pick a category by typing part of its name. */
export function CategoryPicker(props: CategoryPickerProps) {
  const { label, value, onChange, current, clearLabel, without, quiet, onCloseFocus } = props
  const { data: categories = [], isPending, error } = useQuery(categoriesQuery)
  const [ownOpen, setOwnOpen] = useState(false)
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
    return options.filter(({ name, group }) => `${name} ${group}`.toLowerCase().includes(wanted))
  }

  function setOpen(next: boolean) {
    setOwnOpen(next)
    props.onOpenChange?.(next)
  }

  function choose(option: Option) {
    setOpen(false)
    if (option.id !== value) onChange(option.id)
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        aria-label={`${label}: ${selected?.name ?? clearLabel ?? 'none chosen'}`}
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
          if (!onCloseFocus) return
          event.preventDefault()
          onCloseFocus()
        }}
        className="w-64"
      >
        <SearchList
          label="Search categories"
          find={find}
          optionKey={(option) => option.id ?? 'clear'}
          isSelected={(option) => option.id === value}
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
              <CategoryIcon icon={option.icon} />
              <span className="flex-1 truncate">{option.name}</span>
            </>
          )}
        </SearchList>
      </PopoverContent>
    </Popover.Root>
  )
}
