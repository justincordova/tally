import { CircleDashed, Tag } from 'lucide-react'
import { cn } from '@/lib/cn'
import { ICONS } from '@/lib/icons'

/** Decorative: always shown beside the category's name. Null means uncategorized. */
export function CategoryIcon({ icon, className }: { icon: string | null; className?: string }) {
  const Icon = icon === null ? CircleDashed : (ICONS[icon] ?? Tag)
  return <Icon className={cn('size-4 shrink-0 text-muted', className)} aria-hidden />
}
