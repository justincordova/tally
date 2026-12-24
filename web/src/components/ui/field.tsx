import { useId, type ReactNode } from 'react'
import { HintId } from '@/components/ui/field-hint'
import { cn } from '@/lib/cn'

interface FieldProps {
  label: string
  hint?: ReactNode
  className?: string
  children: ReactNode
}

/** Wraps one form control so its label and hint are always connected. */
export function Field({ label, hint, className, children }: FieldProps) {
  const hintId = useId()
  return (
    <div className={cn('space-y-1.5 text-sm', className)}>
      <label className="block space-y-1.5">
        <span className="block font-medium">{label}</span>
        <HintId value={hint ? hintId : undefined}>{children}</HintId>
      </label>
      {hint && (
        <p id={hintId} className="text-muted">
          {hint}
        </p>
      )}
    </div>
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
