import { useState, type ComponentProps } from 'react'
import { Button } from '@/components/ui/button'

interface ConfirmButtonProps {
  /** What the button does, repeated on the button that really does it. */
  label: string
  keepLabel: string
  pending: boolean
  size?: ComponentProps<typeof Button>['size']
  onConfirm: () => void
}

/** Asks once more in the same place before doing something that can't be undone. */
export function ConfirmButton({ label, keepLabel, pending, size, onConfirm }: ConfirmButtonProps) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <Button variant="outline" size={size} pending={pending} onClick={() => setAsking(true)}>
        {label}
      </Button>
    )
  }
  return (
    <div role="group" aria-label={`${label}?`} className="flex flex-wrap gap-2">
      <Button variant="outline" size={size} autoFocus onClick={() => setAsking(false)}>
        {keepLabel}
      </Button>
      <Button
        variant="danger"
        size={size}
        pending={pending}
        onClick={() => {
          setAsking(false)
          onConfirm()
        }}
      >
        {label}
      </Button>
    </div>
  )
}
