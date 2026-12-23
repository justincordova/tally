import { cn } from '@/lib/cn'

const BUNDLES = 10
const STROKES = BUNDLES * 5
const BUNDLE_WIDTH = 30
const WIDTH = BUNDLES * BUNDLE_WIDTH - 5
/** Small, fixed differences in height, so the strokes look counted by hand. */
const OFFSETS = [0.4, -0.5, 0.2, -0.2]

/** Every fifth stroke crosses the four before it. */
function strokePath(index: number): string {
  const left = Math.floor(index / 5) * BUNDLE_WIDTH
  const place = index % 5
  if (place === 4) return `M${left + 1} 15.5L${left + 24} 5.5`
  const x = left + 3.5 + place * 6
  const offset = OFFSETS[place] ?? 0
  return `M${x} ${2.5 + offset}V${18.5 + offset}`
}

const strokePaths = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => strokePath(from + index)).join('')

const TONES = { on_track: 'text-accent', close: 'text-warning', over: 'text-over' }

interface TallyMeterProps {
  /** From 0 to 1. Anything outside is drawn at the nearest end. */
  share: number
  status?: keyof typeof TONES
  /** Where spending is expected to be by now, from 0 to 1. */
  expected?: number | null
  className?: string
}

/**
 * A share counted in fifty strokes, so each bundle of five is a tenth.
 * Decorative: the text beside it carries the same information.
 */
export function TallyMeter({ share, status = 'on_track', expected, className }: TallyMeterProps) {
  // The last stroke waits until everything is used, and the first shows as soon as anything is.
  const filled =
    share >= 1 ? STROKES : share <= 0 ? 0 : Math.min(Math.max(Math.round(share * STROKES), 1), 49)
  const marker = expected == null ? null : Math.min(Math.max(expected, 0), 1) * (WIDTH - 4) + 2
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${marker === null ? 21 : 28}`}
      fill="none"
      strokeWidth="2.4"
      strokeLinecap="round"
      className={cn('block w-full max-w-72', className)}
      aria-hidden
    >
      <path d={strokePaths(filled, STROKES)} className="stroke-control/70" />
      <path
        d={strokePaths(0, filled)}
        stroke="currentColor"
        className={cn('tally-fill', TONES[status])}
      />
      {marker !== null && (
        <path d={`M${marker} 22.5l3.2 4.5h-6.4z`} className="fill-ink stroke-none" />
      )}
    </svg>
  )
}

/** Counts whole things, one stroke each. Decorative, like the meter. */
export function TallyCount({ count, className }: { count: number; className?: string }) {
  const bundles = Math.ceil(count / 5)
  return (
    <span className={cn('flex flex-wrap gap-1.5', className)} aria-hidden>
      {Array.from({ length: bundles }, (_, bundle) => {
        const strokes = Math.min(count - bundle * 5, 5)
        return (
          <svg
            key={bundle}
            viewBox="0 0 25 21"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            className="draw-count h-4"
          >
            {Array.from({ length: strokes }, (_, index) => (
              <path key={index} pathLength="1" d={strokePath(index)} />
            ))}
          </svg>
        )
      })}
    </span>
  )
}
