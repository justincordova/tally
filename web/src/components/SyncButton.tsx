import type { ComponentProps } from 'react'
import { ArrowsClockwise } from '@phosphor-icons/react'
import { useIsSyncing, useSync } from '@/api/queries'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'

export function SyncButton({
  size,
  className,
}: Pick<ComponentProps<typeof Button>, 'size' | 'className'>) {
  const sync = useSync()
  const syncing = useIsSyncing()
  return (
    <Button
      variant="outline"
      size={size}
      className={className}
      pending={syncing}
      onClick={() => sync.mutate()}
    >
      <ArrowsClockwise className={cn(syncing && 'animate-spin')} />
      {syncing ? 'Syncing' : 'Sync now'}
    </Button>
  )
}
