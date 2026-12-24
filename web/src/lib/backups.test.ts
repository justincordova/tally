import { expect, it } from 'vitest'
import { backupProblem } from '@/lib/backups'
import { makeRun } from '@/test/fixtures'

const now = Date.parse('2026-12-23T12:00:00Z')
const backup = (fields = {}) => makeRun({ kind: 'backup', plaid_item_id: null, ...fields })

it('stays quiet while backups are recent, running, or not set up', () => {
  expect(backupProblem(null, now)).toBeNull()
  expect(backupProblem(backup({ started_at: '2026-12-22T03:00:00Z' }), now)).toBeNull()
  expect(
    backupProblem(backup({ started_at: '2026-12-01T03:00:00Z', status: 'running' }), now),
  ).toBeNull()
})

it('speaks up when a backup failed or stopped happening', () => {
  expect(backupProblem(backup({ status: 'failed', error: 'The disk is full.' }), now)).toBe(
    'The last backup failed. The disk is full.',
  )
  expect(backupProblem(backup({ started_at: '2026-12-10T03:00:00Z' }), now)).toMatch(
    /^The last backup is from Dec/,
  )
})
