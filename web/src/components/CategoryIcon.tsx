import { CircleDashed, Tag } from '@phosphor-icons/react'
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
      weight="duotone"
      className={cn('size-[1.125rem] shrink-0', className)}
      style={{ color: toneOf(icon) }}
      aria-hidden
    />
  )
}
