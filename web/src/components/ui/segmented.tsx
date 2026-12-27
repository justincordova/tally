import type { KeyboardEvent, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useIndicator } from '@/lib/use-indicator'

interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: { value: T; label: ReactNode; name?: string }[]
  onChange: (value: T) => void
  className?: string
}

/** Pick one of a few options. The marker glides to the choice. */
export function Segmented<T extends string>(props: SegmentedProps<T>) {
  const { label, value, options, onChange, className } = props
  const { ref, style } = useIndicator<HTMLDivElement>('[aria-checked="true"]', value)

  const hasChoice = options.some((option) => option.value === value)

  function onKeyDown(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
    }
    const step = steps[event.key]
    if (!step) return
    event.preventDefault()
    event.stopPropagation()
    const index = options.findIndex((option) => option.value === value)
    const next = (index + step + options.length) % options.length
    const option = options[next]
    if (!option) return
    onChange(option.value)
    ref.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
  }

  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('relative inline-flex rounded-lg bg-raised p-0.5', className)}
    >
      <span
        aria-hidden
        style={style}
        className="absolute inset-y-0.5 left-0 rounded-md bg-[light-dark(#fff,#3b443f)] shadow-sm"
      />
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.name}
          title={option.name}
          tabIndex={option.value === value || (!hasChoice && index === 0) ? 0 : -1}
          onClick={() => onChange(option.value)}
          className={cn(
            'relative flex min-h-7 flex-1 items-center justify-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors duration-200 pointer-coarse:min-h-11 [&_svg]:size-4',
            option.value === value ? 'font-medium text-ink' : 'text-muted hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
