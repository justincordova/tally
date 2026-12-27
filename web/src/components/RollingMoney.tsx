import type { CSSProperties } from 'react'
import { cn } from '@/lib/cn'
import { formatMoney } from '@/lib/money'

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

/** Longer amounts shrink, so millions still fit on a phone. */
const FULL_SIZE_LENGTH = 11

/** A large figure whose digits roll to the new amount when it changes. */
export function RollingMoney({
  amount,
  absolute,
  dim = true,
  className,
}: {
  amount: string
  absolute?: boolean
  /** Softens the dollar sign and cents. Off for red, which would be too faint. */
  dim?: boolean
  className?: string
}) {
  const text = formatMoney(amount, { absolute })
  const characters = [...text]
  const cents = text.lastIndexOf('.')
  return (
    <span className={cn('figures inline-block', className)}>
      <span className="sr-only">{text}</span>
      <span
        aria-hidden
        className="inline-flex leading-[1.15]"
        style={{ fontSize: `${Math.min(1, FULL_SIZE_LENGTH / text.length)}em` }}
      >
        {characters.map((character, index) => {
          // Counted from the right, so the cents stay the cents when a digit is added in front.
          const key = characters.length - index
          const quiet = dim && (character === '$' || index >= cents)
          if (!/\d/.test(character)) {
            return (
              <span key={key} className={cn(quiet && 'opacity-65')}>
                {character}
              </span>
            )
          }
          return (
            <span key={key} className={cn('h-[1.15em] overflow-hidden', quiet && 'opacity-65')}>
              <span
                className="digit flex flex-col"
                style={{ '--digit': character } as CSSProperties}
              >
                {DIGITS.map((digit) => (
                  <span key={digit}>{digit}</span>
                ))}
              </span>
            </span>
          )
        })}
      </span>
    </span>
  )
}
