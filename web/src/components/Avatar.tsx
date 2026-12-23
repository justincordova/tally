import { UserRound } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Initials from the display name, or a plain figure when there isn't one. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const initials = [words[0], words.length > 1 ? words.at(-1) : undefined]
    .map((word) => (word ? [...word][0] : ''))
    .join('')
    .toUpperCase()
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-on-accent',
        className,
      )}
    >
      {initials || <UserRound className="size-4" />}
    </span>
  )
}
