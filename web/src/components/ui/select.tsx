import type { ComponentProps } from 'react'
import { CaretDown } from '@phosphor-icons/react'
import { cn } from '@/lib/cn'

export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <span className={cn('relative block', className)}>
      <select
        className="select h-9.5 w-full appearance-none truncate rounded-md border border-field bg-surface pr-9 pl-3 text-base transition-[border-color,box-shadow] duration-150 outline-none focus:border-accent focus:ring-3 focus:ring-accent/20 disabled:opacity-60 sm:text-sm"
        {...props}
      >
        {children}
      </select>
      <CaretDown
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
    </span>
  )
}
