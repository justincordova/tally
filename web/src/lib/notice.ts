import { useSyncExternalStore } from 'react'

export interface Notice {
  message: string
  tone: 'info' | 'error'
  action?: { label: string; run: () => void }
}

let current: Notice | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function set(notice: Notice | null) {
  current = notice
  listeners.forEach((listener) => listener())
}

/** Shows one message at a time. Errors stay until dismissed. */
export function showNotice(notice: Notice) {
  clearTimeout(timer)
  set(notice)
  if (notice.tone === 'info') timer = setTimeout(() => set(null), 8000)
}

/** Closes the notice on screen. Pass one to close it only if it's still showing. */
export function dismissNotice(notice = current) {
  if (notice !== current) return
  clearTimeout(timer)
  set(null)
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
