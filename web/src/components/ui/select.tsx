import type { ComponentProps } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'

export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <span className={cn('relative block', className)}>
      <select
        className="h-10 w-full appearance-none rounded-md border border-control bg-surface pr-9 pl-3 text-base disabled:opacity-60 sm:text-sm"
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-3 right-3 size-4 text-muted"
        aria-hidden
      />
    </span>
  )
}
