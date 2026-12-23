import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-10 w-full rounded-md border border-control bg-surface px-3 text-base placeholder:text-muted disabled:opacity-60 aria-invalid:border-over sm:text-sm',
        className,
      )}
      {...props}
    />
  )
}
