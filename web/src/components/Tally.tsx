import { cn } from '@/lib/cn'

/** Small, fixed differences in height, so the strokes look counted by hand. */
const OFFSETS = [0.4, -0.5, 0.2, -0.2]

/** Every fifth stroke crosses the four before it. */
function strokePath(index: number): string {
  if (index === 4) return 'M1 15.5L24 5.5'
  const x = 3.5 + index * 6
  const offset = OFFSETS[index] ?? 0
  return `M${x} ${2.5 + offset}V${18.5 + offset}`
}

/** Counts whole things, one stroke each. Decorative: the number is always beside it. */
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
