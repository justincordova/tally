import { useSyncExternalStore } from 'react'

/** Display choices kept in this browser. public/theme.js applies them before the first paint. */
export type Theme = 'system' | 'light' | 'dark'

const THEME_KEY = 'tally-theme'
const SIDEBAR_KEY = 'tally-sidebar'
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function savePreference(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Storage is blocked. The choice still holds until the page closes.
  }
  listeners.forEach((listener) => listener())
}

function readTheme(): Theme {
  const { theme } = document.documentElement.dataset
  return theme === 'light' || theme === 'dark' ? theme : 'system'
}

export function setTheme(theme: Theme) {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
  // Colors a phone's status bar to match. Each tag holds the color of one theme.
  for (const tag of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const { light, dark, own } = tag.dataset
    tag.content = (theme === 'light' ? light : theme === 'dark' ? dark : own) ?? tag.content
  }
  savePreference(THEME_KEY, theme === 'system' ? null : theme)
}

export const useTheme = () => useSyncExternalStore(subscribe, readTheme)

const readFolded = () => document.documentElement.dataset.sidebar === 'mini'

export function setSidebarFolded(folded: boolean) {
  if (folded) document.documentElement.dataset.sidebar = 'mini'
  else delete document.documentElement.dataset.sidebar
  savePreference(SIDEBAR_KEY, folded ? 'mini' : null)
}

export const toggleSidebar = () => setSidebarFolded(!readFolded())

export const useSidebarFolded = () => useSyncExternalStore(subscribe, readFolded)
