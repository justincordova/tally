import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** Takes focus when its step replaces another, so the keyboard and screen readers follow along. */
export function StepHeading({ className, children }: { className?: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus()
  }, [])
  return (
    <h2 ref={heading} tabIndex={-1} className={cn('font-semibold outline-none', className)}>
      {children}
    </h2>
  )
}
