import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Popover } from 'radix-ui'
import { assistantModelsQuery } from '@/api/assistant'
import type { AssistantProvider } from '@/api/types'
import { DropdownCaret, dropdownBorder, dropdownTrigger } from '@/components/ui/dropdown'
import { PopoverContent } from '@/components/ui/popover'
import { SearchList } from '@/components/ui/search-list'
import { cn } from '@/lib/cn'

interface ModelPickerProps {
  provider: AssistantProvider
  value: string | null
  onChange: (model: string) => void
}

/** Pick one of the provider's models, or type the name of one it doesn't list. */
export function ModelPicker({ provider, value, onChange }: ModelPickerProps) {
  const [open, setOpen] = useState(false)
  const {
    data: models = [],
    isPending,
    error,
  } = useQuery({
    ...assistantModelsQuery(provider),
    enabled: open,
  })

  function find(term: string) {
    const matches = models.filter((model) => model.toLowerCase().includes(term.toLowerCase()))
    return !term || isPending || models.includes(term) ? matches : [...matches, term]
  }

  function choose(model: string) {
    setOpen(false)
    if (model !== value) onChange(model)
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        aria-label={`Model: ${value ?? 'none chosen'}`}
        className={cn(dropdownTrigger, dropdownBorder, 'sm:w-72')}
      >
        <span className={cn('flex-1 truncate', !value && 'text-muted')}>
          {value ?? 'Choose a model'}
        </span>
        <DropdownCaret />
      </Popover.Trigger>
      <PopoverContent align="end" aria-label="Model" className="w-80 max-w-[calc(100vw-1.5rem)]">
        <SearchList
          label="Search models"
          find={find}
          optionKey={(model) => model}
          isSelected={(model) => model === value}
          onChoose={choose}
          status={(_, count) => {
            if (isPending) return 'Loading models'
            if (error) return `${error.message} You can still type a model's name.`
            return count === 0 && "No models found. You can type a model's name."
          }}
        >
          {(model) => (
            <span className="min-w-0 flex-1 break-words">
              {models.includes(model) ? model : `Use "${model}"`}
            </span>
          )}
        </SearchList>
      </PopoverContent>
    </Popover.Root>
  )
}
