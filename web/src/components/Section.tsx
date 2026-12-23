import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface SectionProps {
  title?: ReactNode
  /** Sits at the right of the title, such as a link to the full page. */
  action?: ReactNode
  /** The section's place in the page's entrance, starting at 0. */
  index?: number
  className?: string
  children: ReactNode
}

/** A titled part of a page. A thin line and space set it apart, not a box. */
export function Section({ title, action, index, className, children }: SectionProps) {
  return (
    <section
      className={cn(
        'min-w-0',
        title && 'border-t border-line pt-3 has-[>.rows]:border-t-0 has-[>.rows]:pt-0',
        index !== undefined && 'stagger',
        className,
      )}
      style={index === undefined ? undefined : ({ '--index': index } as CSSProperties)}
    >
      {title && (
        <div className="mb-3 flex min-h-8 items-center justify-between gap-4">
          <h2 className="font-semibold tracking-tight">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}
