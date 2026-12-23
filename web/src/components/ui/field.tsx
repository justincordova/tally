import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface FieldProps {
  label: string
  hint?: ReactNode
  className?: string
  children: ReactNode
}

/** Wraps one form control so its label is always connected. */
export function Field({ label, hint, className, children }: FieldProps) {
  return (
    <label className={cn('block space-y-1.5 text-sm', className)}>
      <span className="block font-medium">{label}</span>
      {children}
      {hint && <span className="block text-muted">{hint}</span>}
    </label>
  )
}

export function FormError({ error }: { error: Error | null | undefined }) {
  if (!error) return null
  return (
    <p role="alert" className="text-sm text-over">
      {error.message}
    </p>
  )
}
