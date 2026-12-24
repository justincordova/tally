import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Dialog as Radix } from 'radix-ui'
import { X } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { currentShift, releaseDirection, trackVelocity } from '@/lib/gesture'
import { playExit } from '@/lib/motion'

interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  /** Slides in along the right edge on wide screens, so the page behind stays readable. */
  side?: boolean
  /** Stays in view below the scrolling content. */
  footer?: ReactNode
  /** Called instead of returning focus to what opened the dialog. */
  onCloseFocus?: () => void
  children: ReactNode
}

/** Closes a phone's bottom sheet when its top is dragged or flicked down. */
function useSheetDrag(close: () => void) {
  const sheet = useRef<HTMLDivElement>(null)
  const drag = useRef<{
    id: number
    from: number
    velocity: ReturnType<typeof trackVelocity>
  } | null>(null)

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    const element = sheet.current
    if (!element || event.pointerType !== 'touch' || !event.isPrimary) return
    if (window.innerWidth >= 640 || (event.target as Element).closest('button')) return
    const shift = currentShift(element)
    element.style.animation = 'none'
    element.style.transition = 'none'
    element.style.transform = `translateY(${shift}px)`
    drag.current = {
      id: event.pointerId,
      from: event.clientY - shift,
      velocity: trackVelocity(),
    }
    drag.current.velocity.add(event.clientY, event.timeStamp)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const current = drag.current
    if (current?.id !== event.pointerId || !sheet.current) return
    current.velocity.add(event.clientY, event.timeStamp)
    sheet.current.style.transform = `translateY(${Math.max(0, event.clientY - current.from)}px)`
  }

  function end(event: PointerEvent<HTMLElement>) {
    const current = drag.current
    const element = sheet.current
    if (current?.id !== event.pointerId || !element) return
    drag.current = null
    const offset = Math.max(0, event.clientY - current.from)
    const speed = current.velocity.read(event.timeStamp)
    const dismissed =
      event.type === 'pointerup' &&
      releaseDirection(offset, speed, element.offsetHeight * 0.35) === 1
    if (dismissed) {
      // The exit carries on from where the finger let go.
      element.style.animation = ''
      close()
      return
    }
    element.style.transition = 'transform 260ms var(--ease-out)'
    element.style.transform = ''
  }

  return {
    sheet,
    handlers: { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end },
  }
}

/** A bottom sheet on phones. On larger screens, a centered dialog or a side panel. */
export function Dialog(props: DialogProps) {
  const { open, onClose, title, description, side, footer, onCloseFocus, children } = props
  // Radix only returns focus to its own trigger, and these dialogs open from page state.
  const [opener] = useState(() => document.activeElement)
  const overlay = useRef<HTMLDivElement>(null)
  const { sheet, handlers } = useSheetDrag(onClose)

  // Pages remove a dialog as soon as it closes, so a copy plays the exit.
  useLayoutEffect(
    () => () => {
      // Read when it closes, because the elements mount after this component does.
      playExit([overlay.current, sheet.current])
    },
    [sheet],
  )

  /** Lets people read or dismiss a notice without closing the dialog under it. */
  function ignoreNotices(event: { target: EventTarget | null; preventDefault: () => void }) {
    if (event.target instanceof Element && event.target.closest('[data-notice]')) {
      event.preventDefault()
    }
  }

  return (
    <Radix.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Radix.Portal>
        <Radix.Overlay
          ref={overlay}
          className="fixed inset-0 z-40 bg-black/40 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in"
        />
        <Radix.Content
          ref={sheet}
          {...(description ? {} : { 'aria-describedby': undefined })}
          onInteractOutside={ignoreNotices}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (onCloseFocus) onCloseFocus()
            else if (
              opener instanceof HTMLElement &&
              opener.isConnected &&
              opener !== document.body
            ) {
              opener.focus()
            } else if (document.activeElement === document.body) {
              document.getElementById('content')?.focus()
            }
          }}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl border border-b-0 border-line bg-surface shadow-pop outline-none data-[state=closed]:animate-sheet-out data-[state=open]:animate-sheet-in',
            side
              ? 'sm:inset-y-2 sm:right-2 sm:left-auto sm:max-h-none sm:w-[27rem] sm:rounded-2xl sm:border-b sm:data-[state=closed]:animate-panel-out sm:data-[state=open]:animate-panel-in'
              : 'sm:inset-0 sm:m-auto sm:h-fit sm:w-full sm:max-w-[30rem] sm:rounded-2xl sm:border-b sm:data-[state=closed]:animate-pop-out sm:data-[state=open]:animate-pop-in',
          )}
        >
          <div
            className="shrink-0 px-5 pt-2.5 pb-4 max-sm:touch-none sm:px-6 sm:pt-5"
            {...handlers}
          >
            <div aria-hidden className="mx-auto mb-3.5 h-1 w-9 rounded-full bg-control sm:hidden" />
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <Radix.Title className="text-lg leading-snug font-semibold tracking-tight break-words">
                  {title}
                </Radix.Title>
                {description && (
                  <Radix.Description className="text-sm text-muted">
                    {description}
                  </Radix.Description>
                )}
              </div>
              <Radix.Close asChild>
                <Button variant="ghost" size="icon" className="-mt-1 -mr-2" aria-label="Close">
                  <X />
                </Button>
              </Radix.Close>
            </div>
          </div>
          <div
            data-scroll
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6"
          >
            {children}
          </div>
          {footer && (
            <div className="shrink-0 border-t border-line px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5">
              {footer}
            </div>
          )}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
