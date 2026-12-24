import { Monitor, Moon, Sun } from '@phosphor-icons/react'

export const THEMES = [
  { value: 'system', label: 'Device', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
] as const
