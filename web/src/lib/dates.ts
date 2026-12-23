/** API dates are plain YYYY-MM-DD days. Formatting in UTC keeps them from shifting. */
function format(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )
}

export const formatDay = (day: string) => format(day, { month: 'short', day: 'numeric' })

export const formatLongDay = (day: string) =>
  format(day, { weekday: 'long', month: 'long', day: 'numeric' })

export const formatMonth = (day: string) => format(day, { month: 'long', year: 'numeric' })

export const formatShortMonth = (day: string) => format(day, { month: 'short' })

export const monthOf = (day: string) => `${day.slice(0, 7)}-01`

export function addMonths(month: string, count: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count
  const year = Math.floor(index / 12)
  return `${year}-${String((index % 12) + 1).padStart(2, '0')}-01`
}
