import type { ReactNode } from 'react'
import { RollingMoney } from '@/components/RollingMoney'
import { cn } from '@/lib/cn'

interface FigureProps {
  amount: string
  /** What the amount is, such as "left to spend". */
  label: ReactNode
  absolute?: boolean
  /** Turns red, and drops the minus sign because the label says "over". */
  over?: boolean
  size?: 'page' | 'overview'
}

/** The one large amount at the top of a page. */
export function Figure({ amount, label, absolute, over = false, size = 'page' }: FigureProps) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3">
      <RollingMoney
        amount={amount}
        absolute={absolute || over}
        dim={!over}
        className={cn(
          'font-display font-semibold',
          size === 'overview'
            ? 'text-[clamp(2.75rem,9vw,4rem)] tracking-[-0.035em]'
            : 'text-[2.75rem] tracking-[-0.03em]',
          over && 'text-over',
        )}
      />
      <span className="text-lg text-muted">{label}</span>
    </p>
  )
}
