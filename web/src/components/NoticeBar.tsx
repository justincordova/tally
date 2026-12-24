import { CheckCircle, WarningCircle, X } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'

import { dismissNotice, useNotice, type Notice } from '@/lib/notice'

export function NoticeBar() {
  const notice = useNotice()
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--dock)+1rem)] z-60 flex justify-center lg:bottom-6 lg:left-[calc(var(--side)+1rem)]"
    >
      {notice && <Toast notice={notice} />}
    </div>
  )
}

function Toast({ notice }: { notice: Notice }) {
  const isError = notice.tone === 'error'
  const Icon = isError ? WarningCircle : CheckCircle
  return (
    <div
      data-notice
      className="toast pointer-events-auto flex max-w-lg items-center gap-2.5 rounded-xl border border-control bg-surface py-1.5 pr-1.5 pl-3.5 text-sm shadow-pop"
    >
      <Icon className={cn('size-4 shrink-0', isError ? 'text-over' : 'text-accent')} aria-hidden />
      <p className="py-1.5">{notice.message}</p>
      {notice.action && (
        <Button
          variant="ghost"
          size="sm"
          className="text-accent hover:text-accent"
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
        onClick={() => dismissNotice()}
      >
        <X />
      </Button>
    </div>
  )
}
