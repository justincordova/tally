import { Check } from '@phosphor-icons/react'
import { Select as Radix } from 'radix-ui'
import {
  DropdownCaret,
  dropdownBorder,
  dropdownOption,
  dropdownPanel,
  dropdownTrigger,
} from '@/components/ui/dropdown'
import { useDescription } from '@/components/ui/field-hint'
import { cn } from '@/lib/cn'

interface SelectProps<T extends string> {
  options: readonly { value: T; label: string }[]
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
  /** Shown while nothing is chosen. */
  placeholder?: string
  /** Sends the value with the form around it. */
  name?: string
  required?: boolean
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

/** Pick one of a short list. Long lists that need a search use `SearchList`. */
export function Select<T extends string>(props: SelectProps<T>) {
  const { options, value, defaultValue, onChange, className, 'aria-label': label, ...root } = props
  const { placeholder = options.find((option) => option.value === '')?.label, ...rest } = root
  const description = useDescription()
  return (
    <span className={cn('relative block', className)}>
      <Radix.Root
        value={value}
        defaultValue={defaultValue}
        onValueChange={(next) => onChange?.(next as T)}
        {...rest}
      >
        <Radix.Trigger
          aria-label={label}
          aria-describedby={description}
          className={cn(dropdownTrigger, dropdownBorder, 'data-[placeholder]:text-muted')}
        >
          <span className="min-w-0 flex-1 truncate">
            <Radix.Value placeholder={placeholder} />
          </span>
          <DropdownCaret />
        </Radix.Trigger>
        <Radix.Portal>
          <Radix.Content
            position="popper"
            sideOffset={6}
            collisionPadding={12}
            className={cn(
              dropdownPanel,
              'max-h-[min(20rem,var(--radix-select-content-available-height))] max-w-[calc(100vw-1.5rem)] min-w-(--radix-select-trigger-width) origin-(--radix-select-content-transform-origin) overflow-hidden',
            )}
          >
            <Radix.Viewport className="p-1.5">
              {options.map((option) => (
                <Radix.Item
                  key={option.value}
                  value={option.value}
                  className={cn(
                    dropdownOption,
                    'data-[highlighted]:bg-raised data-[state=checked]:font-medium',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">
                    <Radix.ItemText>{option.label}</Radix.ItemText>
                  </span>
                  <span className="size-4 shrink-0">
                    <Radix.ItemIndicator>
                      <Check className="size-4 text-accent" aria-hidden />
                    </Radix.ItemIndicator>
                  </span>
                </Radix.Item>
              ))}
            </Radix.Viewport>
          </Radix.Content>
        </Radix.Portal>
      </Radix.Root>
    </span>
  )
}
