import { IS_STATIC_DEMO } from '@/lib/demo'

const ALL_SECTIONS = ['profile', 'appearance', 'assistant', 'data', 'shortcuts'] as const
export type SettingsSection = (typeof ALL_SECTIONS)[number]

/** The browse-only site has no login, so it has no profile or assistant. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = IS_STATIC_DEMO
  ? ALL_SECTIONS.filter((section) => section !== 'profile' && section !== 'assistant')
  : ALL_SECTIONS

export const readSection = (value: unknown): SettingsSection | undefined =>
  SETTINGS_SECTIONS.find((section) => section === value)
