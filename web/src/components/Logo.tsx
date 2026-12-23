import { cn } from '@/lib/cn'

interface LogoProps {
  className?: string
  /** Counts out the mark, stroke by stroke. */
  draw?: boolean
}

/** Four strokes and the one that closes the bundle. */
export function Logo({ className, draw }: LogoProps) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      className={cn(draw && 'draw-mark', className)}
      aria-hidden="true"
    >
      <path pathLength="1" d="M6 5.5V22.5" />
      <path pathLength="1" d="M11.3 4.5V23.5" />
      <path pathLength="1" d="M16.7 5V23" />
      <path pathLength="1" d="M22 4.5V22.5" />
      <path pathLength="1" d="M2.5 19.5L25.5 8.5" />
    </svg>
  )
}
