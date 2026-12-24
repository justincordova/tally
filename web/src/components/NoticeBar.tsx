import { useLayoutEffect, useRef } from 'react'
import { CheckCircle, WarningCircle, X } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { cn } from '@/lib/cn'
import { playExit } from '@/lib/motion'
import { dismissNotice, holdNotice, releaseNotice, useNotice, type Notice } from '@/lib/notice'
import { shortcutLabel } from '@/lib/platform'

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
  const box = useRef<HTMLDivElement>(null)
  /** What had focus before the notice did. */
  const before = useRef<EventTarget | null>(null)
  const isError = notice.tone === 'error'
  const { action } = notice
  const shortcut = action?.shortcut ?? (action?.label === 'Undo' && shortcutLabel('Z'))
  const Icon = isError ? WarningCircle : CheckCircle

  useLayoutEffect(
    () => () => {
      const hadFocus = box.current?.contains(document.activeElement)
      playExit([box.current], { inPlace: true })
      const target = before.current
      if (hadFocus && target instanceof HTMLElement && target.isConnected) target.focus()
    },
    [],
  )

  return (
    <div
      ref={box}
      data-notice
      onPointerEnter={holdNotice}
      onPointerLeave={releaseNotice}
      onFocus={(event) => {
        holdNotice()
        if (!event.currentTarget.contains(event.relatedTarget)) before.current = event.relatedTarget
      }}
      onBlur={releaseNotice}
      className="toast pointer-events-auto flex max-w-lg min-w-0 items-center gap-2.5 rounded-xl border border-control bg-surface py-1.5 pr-1.5 pl-3.5 text-sm shadow-pop data-[state=closed]:animate-fade-out data-[state=closed]:transition-none"
    >
      <Icon className={cn('size-4 shrink-0', isError ? 'text-over' : 'text-accent')} aria-hidden />
      <p className="min-w-0 py-1.5 break-words">{notice.message}</p>
      {action && (
        <Button
          variant="ghost"
          size="sm"
          className="text-accent hover:text-accent"
          onClick={() => {
            action.run()
            // The action may have shown a notice of its own.
            dismissNotice(notice)
          }}
        >
          {action.label}
          {shortcut && (
            <span className="max-md:hidden" aria-hidden>
              <Kbd>{shortcut}</Kbd>
            </span>
          )}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Dismiss"
        onClick={() => dismissNotice(notice)}
      >
        <X />
      </Button>
    </div>
  )
}
