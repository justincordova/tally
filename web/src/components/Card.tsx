import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface CardProps {
  title?: ReactNode
  /** Sits at the right of the title, such as a link to the full page. */
  action?: ReactNode
  /** The card's place in the page's entrance, starting at 0. */
  index?: number
  /** Lists run to the card's edges, so they bring their own padding. */
  flush?: boolean
  className?: string
  children: ReactNode
}

export function Card({ title, action, index, flush, className, children }: CardProps) {
  return (
    <section
      className={cn('card min-w-0', index !== undefined && 'stagger', className)}
      style={index === undefined ? undefined : ({ '--index': index } as CSSProperties)}
    >
      {title && (
        <div className="flex min-h-13 items-center justify-between gap-4 px-5 pt-3">
          <h2 className="font-semibold tracking-tight">{title}</h2>
          {action}
        </div>
      )}
      <div className={cn(!flush && 'px-5 pb-5', !flush && !title && 'pt-5')}>{children}</div>
    </section>
  )
}
