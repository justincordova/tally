import type { SyncRun } from '@/api/types'
import { formatTime } from '@/lib/dates'

const LATE = 2 * 24 * 60 * 60_000

/** What's wrong with the daily backups, if anything. None at all means they aren't set up. */
export function backupProblem(latest: SyncRun | null, now = Date.now()): string | null {
  if (!latest || latest.status === 'running') return null
  if (latest.status === 'failed') return `The last backup failed. ${latest.error ?? ''}`.trim()
  if (now - Date.parse(latest.started_at) < LATE) return null
  return `The last backup is from ${formatTime(latest.started_at)}. Tally should make one every day.`
}
