import { useSyncExternalStore } from 'react'

export interface Notice {
  message: string
  tone: 'info' | 'error'
  action?: {
    label: string
    /** The key that does the same, where the page has one. */
    shortcut?: string
    run: () => void
  }
}

let current: Notice | null = null
let timer: ReturnType<typeof setTimeout> | undefined

const SHOWN_FOR = 8000
const SHOWN_AFTER_READING = 3000
const listeners = new Set<() => void>()

function set(notice: Notice | null) {
  current = notice
  listeners.forEach((listener) => listener())
}

/** Shows one message at a time. Errors stay until dismissed. */
export function showNotice(notice: Notice) {
  set(notice)
  startTimer(SHOWN_FOR)
}

function startTimer(duration: number) {
  clearTimeout(timer)
  if (current?.tone === 'info') timer = setTimeout(() => set(null), duration)
}

/** Keeps the notice up while it's being read or its button has focus. */
export const holdNotice = () => clearTimeout(timer)
export const releaseNotice = () => startTimer(SHOWN_AFTER_READING)

/** Closes the notice on screen. Pass one to close it only if it's still showing. */
export function dismissNotice(notice = current) {
  if (notice !== current) return
  clearTimeout(timer)
  set(null)
}

/** Runs the Undo on screen, and reports whether there was one. */
export function undoFromNotice(): boolean {
  const notice = current
  if (notice?.action?.label !== 'Undo') return false
  notice.action.run()
  dismissNotice(notice)
  return true
}

export function useNotice(): Notice | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}
