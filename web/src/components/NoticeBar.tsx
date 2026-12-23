import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { dismissNotice, useNotice } from '@/lib/notice'

export function NoticeBar() {
  const notice = useNotice()
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-60 flex justify-center md:bottom-6"
    >
      {notice && (
        <div
          data-notice
          className={cn(
            'pointer-events-auto flex max-w-lg items-center gap-2 rounded-lg border bg-surface py-1.5 pr-1.5 pl-4 text-sm shadow-lg',
            notice.tone === 'error' ? 'border-over' : 'border-line',
          )}
        >
          <p className={cn('py-1', notice.tone === 'error' && 'text-over')}>{notice.message}</p>
          {notice.action && (
            <Button
              variant="ghost"
              size="sm"
              className="text-accent"
              onClick={() => {
                notice.action?.run()
                dismissNotice()
              }}
            >
              {notice.action.label}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Dismiss"
            onClick={dismissNotice}
          >
            <X />
          </Button>
        </div>
      )}
    </div>
  )
}
