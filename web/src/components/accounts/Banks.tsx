import { Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { plaidItemsQuery, syncRunsQuery, useRemoveBank } from '@/api/queries'
import type { PlaidItem } from '@/api/types'
import { PlaidConnect } from '@/components/accounts/LazyPlaidConnect'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { SyncButton } from '@/components/SyncButton'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { FormError } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import { formatTime } from '@/lib/dates'

const ITEM_STATUS: Record<PlaidItem['status'], string> = {
  active: 'Connected',
  login_required: 'Needs you to log in again',
  error: "Couldn't update",
  removed: 'Removed',
}

export function Banks() {
  const banks = useQuery(plaidItemsQuery)
  const { data } = banks
  const [removing, setRemoving] = useState<PlaidItem | null>(null)
  const items = data?.items ?? []
  return (
    <>
      {!data && banks.error && (
        <Section title="Connected banks">
          <QueryState query={banks}>{() => null}</QueryState>
        </Section>
      )}
      {items.length > 0 && (
        <Section title="Connected banks" action={<SyncButton size="sm" />}>
          <ul className="rows">
            {items.map((item) => {
              const broken = item.status !== 'active'
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
                >
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate font-medium">{item.institution_name}</p>
                    <p className={cn('text-sm', broken ? 'text-warning' : 'text-muted')}>
                      {ITEM_STATUS[item.status]}
                      {item.last_synced_at
                        ? `, last updated ${formatTime(item.last_synced_at)}`
                        : ', not updated yet'}
                      {!item.history_complete && !broken && '. Older history is still arriving'}
                    </p>
                  </div>
                  {item.status === 'login_required' && (
                    <Suspense>
                      <PlaidConnect item={item} />
                    </Suspense>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${item.institution_name}`}
                    onClick={() => setRemoving(item)}
                  >
                    Remove
                  </Button>
                </li>
              )
            })}
          </ul>
        </Section>
      )}
      {data && data.recorded_count > 0 && (
        <p className="mt-3 text-sm text-muted">
          {data.recorded_count} of {data.limit} Plaid connections used. Removing a bank doesn't free
          its place.
        </p>
      )}
      <RecentRuns items={items} />
      {removing && <RemoveBank item={removing} onClose={() => setRemoving(null)} />}
    </>
  )
}

function RemoveBank({ item, onClose }: { item: PlaidItem; onClose: () => void }) {
  const remove = useRemoveBank()
  const run = (keep_history: boolean) =>
    remove.mutate({ id: item.id, keep_history }, { onSuccess: onClose })
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Remove ${item.institution_name}?`}
      description="Tally stops updating it and its accounts leave your net worth from today. This can't be undone, and the Plaid connection stays used up."
    >
      <div className="space-y-4">
        <FormError error={remove.error} />
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" disabled={remove.isPending} onClick={() => run(true)}>
            Remove and keep its history
          </Button>
          <Button variant="danger" disabled={remove.isPending} onClick={() => run(false)}>
            Remove and hide its history
          </Button>
        </div>
        <p className="text-sm text-muted">
          Hide the history if you plan to connect this bank again, so nothing counts twice.
        </p>
      </div>
    </Dialog>
  )
}

const RUN_KIND = { plaid: 'Bank sync', csv: 'CSV import', backup: 'Backup' }

function RecentRuns({ items }: { items: PlaidItem[] }) {
  const runs = useQuery(syncRunsQuery)
  const { data = [] } = runs
  if (!runs.data && runs.error) {
    return (
      <Section title="Recent activity">
        <QueryState query={runs}>{() => null}</QueryState>
      </Section>
    )
  }
  if (data.length === 0) return null
  const bankName = (id: number | null) =>
    items.find((item) => item.id === id)?.institution_name ?? null
  return (
    <Section title="Recent activity">
      <ul className="rows text-sm">
        {data.slice(0, 8).map((run) => (
          <li key={run.id} className="flex flex-wrap justify-between gap-x-6 gap-y-0.5 px-5 py-2.5">
            <span>{bankName(run.plaid_item_id) ?? RUN_KIND[run.kind]}</span>
            <span className={cn('flex-1', run.status === 'failed' ? 'text-over' : 'text-muted')}>
              {run.status === 'failed'
                ? `Failed. ${run.error ?? ''}`
                : run.status === 'running'
                  ? 'In progress'
                  : run.kind === 'backup'
                    ? 'Saved'
                    : `${run.added} added, ${run.modified} changed, ${run.removed} removed`}
            </span>
            <time dateTime={run.started_at} className="text-muted">
              {formatTime(run.started_at)}
            </time>
          </li>
        ))}
      </ul>
    </Section>
  )
}
