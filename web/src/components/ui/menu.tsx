import { DropdownMenu as Radix } from 'radix-ui'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useIndicator } from '@/lib/use-indicator'

// eslint-disable-next-line react-refresh/only-export-components
export const Menu = Radix.Root
// eslint-disable-next-line react-refresh/only-export-components
export const MenuTrigger = Radix.Trigger

export function MenuContent({ className, ...props }: ComponentProps<typeof Radix.Content>) {
  return (
    <Radix.Portal>
      <Radix.Content
        sideOffset={8}
        collisionPadding={12}
        className={cn(
          'z-50 w-60 origin-(--radix-dropdown-menu-content-transform-origin) rounded-xl border border-control bg-surface p-1.5 shadow-pop outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in',
          className,
        )}
        {...props}
      />
    </Radix.Portal>
  )
}

export function MenuItem({ className, ...props }: ComponentProps<typeof Radix.Item>) {
  return (
    <Radix.Item
      className={cn(
        'flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm outline-none select-none data-[highlighted]:bg-raised pointer-coarse:h-11 [&_svg]:size-4 [&_svg]:text-muted',
        className,
      )}
      {...props}
    />
  )
}

export const MenuSeparator = () => <Radix.Separator className="-mx-1.5 my-1.5 h-px bg-line" />

interface MenuChoiceProps<T extends string> {
  label: string
  value: T
  options: { value: T; label: ReactNode; name: string }[]
  onChange: (value: T) => void
}

/** One choice of a few, laid out in a row. The menu stays open to show the result. */
export function MenuChoice<T extends string>(props: MenuChoiceProps<T>) {
  const { label, value, options, onChange } = props
  const { ref, style } = useIndicator<HTMLDivElement>('[aria-checked="true"]', value)
  return (
    <Radix.RadioGroup
      ref={ref}
      aria-label={label}
      value={value}
      onValueChange={(next) => onChange(next as T)}
      className="relative inline-flex rounded-lg bg-raised p-0.5"
    >
      <span
        aria-hidden
        style={style}
        className="absolute inset-y-0.5 left-0 rounded-md bg-[light-dark(#fff,#3b443f)] shadow-sm"
      />
      {options.map((option) => (
        <Radix.RadioItem
          key={option.value}
          value={option.value}
          aria-label={option.name}
          title={option.name}
          onSelect={(event) => event.preventDefault()}
          className="relative grid h-7 w-10 cursor-pointer place-items-center rounded-md text-muted outline-none data-[highlighted]:ring-2 data-[highlighted]:ring-accent data-[state=checked]:text-ink pointer-coarse:h-10 [&_svg]:size-4"
        >
          {option.label}
        </Radix.RadioItem>
      ))}
    </Radix.RadioGroup>
  )
}
