import type { ComponentProps } from 'react'
import { ArrowsClockwise } from '@phosphor-icons/react'
import { useSync } from '@/api/queries'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'

export function SyncButton({ size }: Pick<ComponentProps<typeof Button>, 'size'>) {
  const sync = useSync()
  return (
    <Button
      variant="outline"
      size={size}
      aria-disabled={sync.isPending}
      onClick={() => !sync.isPending && sync.mutate()}
    >
      <ArrowsClockwise className={cn(sync.isPending && 'animate-spin')} />
      {sync.isPending ? 'Syncing' : 'Sync now'}
    </Button>
  )
}
