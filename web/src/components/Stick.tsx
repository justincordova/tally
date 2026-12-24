import { cn } from '@/lib/cn'
import { cutPieces } from '@/lib/stick'

const HEIGHT = 14
/** Each cut goes this deep and this far to either side. */
const DEPTH = 8.5
const HALF = 2.6

const TONES = { on_track: 'text-accent', close: 'text-warning', over: 'text-over' }

/** The used part of the stick, with a cut where each purchase ends. */
function usedPath(pieces: number[]): string {
  let path = `M0 ${HEIGHT}V0`
  let end = 0
  pieces.forEach((width, index) => {
    end += width
    path += `H${end - HALF}L${end} ${DEPTH}`
    if (index < pieces.length - 1) path += `L${end + HALF} 0`
  })
  return `${path}V${HEIGHT}Z`
}

/** The uncut rest, which shares the last cut with the used part. */
const restPath = (used: number, length: number) =>
  used <= 0
    ? `M0 0H${length}V${HEIGHT}H0Z`
    : `M${used} ${HEIGHT}V${DEPTH}L${Math.min(used + HALF, length)} 0H${length}V${HEIGHT}Z`

interface StickProps {
  /** From 0 to 1. Anything outside is drawn at the nearest end. */
  share: number
  /** Money out as decimal strings. They only set how far apart the cuts are. */
  purchases: string[]
  status?: keyof typeof TONES
  /** Where spending is expected to be by now, from 0 to 1. */
  expected?: number | null
  /** For a page's main figure: twice as long, except on phones. */
  wide?: boolean
  className?: string
}

/**
 * A budget as a tally stick: every purchase cuts a notch, further along the more it cost,
 * and the pale, uncut wood is what's left.
 * Decorative: the text beside it carries the same information.
 */
export function Stick({ wide, className, ...stick }: StickProps) {
  if (!wide) return <Drawing {...stick} length={288} className={className} />
  return (
    <div className={className}>
      <Drawing {...stick} length={320} className="sm:hidden" />
      <Drawing {...stick} length={640} className="max-sm:hidden" />
    </div>
  )
}

function Drawing({
  share,
  purchases,
  status = 'on_track',
  expected,
  length,
  className,
}: Omit<StickProps, 'wide'> & { length: number }) {
  const inside = (value: number) => Math.min(Math.max(value, 0), 1)
  const used = inside(share) * length
  const pieces = cutPieces(purchases, used)
  const marker = expected == null ? null : inside(expected) * (length - 8) + 4
  return (
    <svg
      viewBox={`0 0 ${length} ${marker === null ? HEIGHT : HEIGHT + 8}`}
      fill="currentColor"
      className={cn('block w-full', TONES[status], className)}
      style={{ maxWidth: length }}
      aria-hidden
    >
      {used < length && <path d={restPath(used, length)} className="fill-control" />}
      {used > 0 && <path d={usedPath(pieces)} className="stick-used" />}
      {marker !== null && (
        <path d={`M${marker} ${HEIGHT + 2.5}l3.4 5h-6.8z`} className="fill-ink" />
      )}
    </svg>
  )
}

/** Two halves of a split stick. They slide together when the row they are in is approved. */
export function SplitMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 30 18"
      fill="currentColor"
      className={cn('split-mark', className)}
      aria-hidden
    >
      <path d="M2 2H28V8.4H19L15 4.4L11 8.4H2Z" />
      <path d="M2 9.6H11.5L15 6.1L18.5 9.6H28V16H2Z" />
    </svg>
  )
}
