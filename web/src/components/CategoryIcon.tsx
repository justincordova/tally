import type { CSSProperties } from 'react'
import { CircleDashed, Tag } from 'lucide-react'
import { cn } from '@/lib/cn'
import { ICONS, toneOf } from '@/lib/icons'

interface CategoryIconProps {
  icon: string | null
  className?: string
}

/** Decorative: always shown beside the category's name. Null means uncategorized. */
export function CategoryIcon({ icon, className }: CategoryIconProps) {
  const Icon = icon === null ? CircleDashed : (ICONS[icon] ?? Tag)
  return (
    <Icon
      className={cn('size-4 shrink-0', className)}
      style={{ color: toneOf(icon) }}
      aria-hidden
    />
  )
}

/** The icon on a softly tinted square, for lists where the category helps you scan. */
export function CategoryTile({ icon, className }: CategoryIconProps) {
  const style = {
    '--tone': toneOf(icon),
    backgroundColor: 'color-mix(in oklab, var(--tone) 13%, transparent)',
  } as CSSProperties
  return (
    <span
      style={style}
      className={cn('grid size-9 shrink-0 place-items-center rounded-lg', className)}
      aria-hidden
    >
      <CategoryIcon icon={icon} className="size-[1.125rem]" />
    </span>
  )
}
