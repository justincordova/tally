import type { ComponentProps } from 'react'
import { useDescription } from '@/components/ui/field-hint'
import { cn } from '@/lib/cn'

const box =
  'w-full rounded-md border border-field bg-surface px-3 text-base transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-muted focus:border-accent focus:ring-3 focus:ring-accent/20 disabled:opacity-60 aria-invalid:border-over aria-invalid:focus:ring-over/20 pointer-fine:text-sm'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  const description = useDescription(props['aria-describedby'])
  return (
    <input
      className={cn(box, 'h-9.5 pointer-coarse:h-11', className)}
      {...props}
      aria-describedby={description}
    />
  )
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(box, 'block py-2', className)} {...props} />
}
