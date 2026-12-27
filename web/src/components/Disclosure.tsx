import type { ReactNode } from 'react'
import { CaretRight } from '@phosphor-icons/react'
import { cn } from '@/lib/cn'

interface DisclosureProps {
  title: ReactNode
  /** Whether it starts open. */
  open?: boolean
  className?: string
  children: ReactNode
}

/** Something rarely needed, folded under its title. */
export function Disclosure({ title, open, className, children }: DisclosureProps) {
  return (
    <details className={cn('group', className)} open={open}>
      <summary className="flex h-9.5 cursor-pointer list-none items-center gap-1.5 text-sm font-medium pointer-coarse:h-11 [&::-webkit-details-marker]:hidden">
        <CaretRight
          className="size-3.5 text-muted transition-transform duration-150 group-open:rotate-90"
          aria-hidden
        />
        {title}
      </summary>
      {children}
    </details>
  )
}
