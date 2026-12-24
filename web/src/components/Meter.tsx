import { cn } from '@/lib/cn'

const TONES = { on_track: 'bg-accent', close: 'bg-warning', over: 'bg-over' }

interface MeterProps {
  /** From 0 to 1. Anything outside is drawn at the nearest end. */
  share: number
  status?: keyof typeof TONES
  /** Where spending is expected to be by now, from 0 to 1. */
  expected?: number | null
  className?: string
}

const percent = (value: number) => `${Math.min(Math.max(value, 0), 1) * 100}%`

/** How much of a budget is used. Decorative: the text beside it carries the same information. */
export function Meter({ share, status = 'on_track', expected, className }: MeterProps) {
  return (
    <div className={cn('relative h-2', className)} aria-hidden>
      <div className="h-full overflow-hidden rounded-full bg-control/60">
        <div
          className={cn('meter-fill h-full rounded-full', TONES[status])}
          style={{ width: percent(share) }}
        />
      </div>
      {expected != null && (
        <span
          className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-ink"
          style={{ left: percent(expected) }}
        />
      )}
    </div>
  )
}
