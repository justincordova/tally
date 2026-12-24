/** API dates are plain YYYY-MM-DD days. Formatting in UTC keeps them from shifting. */
function format(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )
}

export const formatDay = (day: string) => format(day, { month: 'short', day: 'numeric' })

export const formatFullDay = (day: string) =>
  format(day, { month: 'short', day: 'numeric', year: 'numeric' })

export const formatLongDay = (day: string) =>
  format(day, { weekday: 'long', month: 'long', day: 'numeric' })

/** Months are YYYY-MM. */
export const formatMonth = (month: string) =>
  format(`${month}-01`, { month: 'long', year: 'numeric' })

export const formatMonthName = (month: string) => format(`${month}-01`, { month: 'long' })

export const formatShortMonth = (month: string) => format(`${month}-01`, { month: 'short' })

export const monthOf = (day: string) => day.slice(0, 7)

export const isMonth = (value: unknown): value is string =>
  typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value)

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  // February 31 parses as a day in March, so it has to come back unchanged.
  const time = Date.parse(value)
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value)
}

export function addMonths(month: string, count: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count
  const year = Math.floor(index / 12)
  return `${year}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** The first and last day of a month, for the activity filters. */
export function monthRange(month: string): { from: string; to: string } {
  const end = new Date(`${addMonths(month, 1)}-01T00:00:00Z`)
  end.setUTCDate(0)
  return { from: `${month}-01`, to: end.toISOString().slice(0, 10) }
}

export function addDays(day: string, count: number): string {
  return new Date(Date.parse(day) + count * 86_400_000).toISOString().slice(0, 10)
}

/** 0 is Sunday. */
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

/** "today", "tomorrow", "in 5 days", "3 days ago" */
export function relativeDay(day: string, today: string): string {
  return new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' }).format(
    daysBetween(today, day),
    'day',
  )
}

/** Timestamps are real moments, so these use the reader's own timezone. */
export function formatTime(timestamp: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(timestamp))
}
