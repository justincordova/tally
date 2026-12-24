import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface SectionProps {
  title?: ReactNode
  /** Sits at the right of the title, such as a link to the full page. */
  action?: ReactNode
  className?: string
  children: ReactNode
}

/** A titled part of a page. A thin line and space set it apart, not a box. */
export function Section({ title, action, className, children }: SectionProps) {
  return (
    <section
      className={cn(
        'min-w-0',
        title && 'border-t border-line pt-3 has-[>.rows]:border-t-0 has-[>.rows]:pt-0',
        className,
      )}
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
