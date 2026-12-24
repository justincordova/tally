import type { ComponentProps } from 'react'
import { useDescription } from '@/components/ui/field-hint'
import { cn } from '@/lib/cn'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  const description = useDescription(props['aria-describedby'])
  return (
    <input
      className={cn(
        'h-9.5 w-full rounded-md border border-field bg-surface px-3 text-base transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-muted focus:border-accent focus:ring-3 focus:ring-accent/20 disabled:opacity-60 aria-invalid:border-over aria-invalid:focus:ring-over/20 sm:text-sm',
        className,
      )}
      {...props}
      aria-describedby={description}
    />
  )
}
