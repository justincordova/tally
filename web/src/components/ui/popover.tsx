import { Popover as Radix } from 'radix-ui'
import type { ComponentProps } from 'react'
import { dropdownPanel } from '@/components/ui/dropdown'
import { cn } from '@/lib/cn'

export function PopoverContent({ className, ...props }: ComponentProps<typeof Radix.Content>) {
  return (
    <Radix.Portal>
      <Radix.Content
        sideOffset={6}
        collisionPadding={12}
        className={cn(
          dropdownPanel,
          'origin-(--radix-popover-content-transform-origin)',
          className,
        )}
        {...props}
      />
    </Radix.Portal>
  )
}
