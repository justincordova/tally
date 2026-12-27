import { Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { plaidItemsQuery, syncRunsQuery, useRemoveBank, useUndoImport } from '@/api/queries'
import type { PlaidItem, SyncRun } from '@/api/types'
import { Disclosure } from '@/components/Disclosure'
import { PlaidConnect } from '@/components/accounts/LazyPlaidConnect'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { SyncButton } from '@/components/SyncButton'
import { IS_STATIC_DEMO } from '@/lib/demo'
import { Button } from '@/components/ui/button'
import { ConfirmButton } from '@/components/ui/confirm-button'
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
    <div className="mt-8 space-y-8">
      {!data && banks.error && (
        <Section title="Connected banks">
          <QueryState query={banks}>{() => null}</QueryState>
        </Section>
      )}
      {items.length > 0 && (
        <Section title="Connected banks" action={<SyncButton size="sm" />}>
          <ul className="rows">
            {items.map((item) => {
              const broken = item.status !== 'active' || !item.readable
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3.5"
                >
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate font-medium">{item.institution_name}</p>
                    <p className={cn('text-sm', broken ? 'text-warning' : 'text-muted')}>
                      {item.readable
                        ? ITEM_STATUS[item.status]
                        : "Tally can't read this connection"}
                      {item.last_synced_at
                        ? `, last updated ${formatTime(item.last_synced_at)}`
                        : ', not updated yet'}
                      {!item.history_complete && !broken && '. Older history is still arriving'}
                    </p>
                  </div>
                  {item.readable && ['login_required', 'active'].includes(item.status) && (
                    <Suspense>
                      <PlaidConnect item={item} choosing={!broken} />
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
        <p className="text-sm text-muted">
          {data.recorded_count} of {data.limit} Plaid connections used. Removing a bank doesn't free
          its place.
        </p>
      )}
      <RecentRuns items={items} />
      {removing && <RemoveBank item={removing} onClose={() => setRemoving(null)} />}
    </div>
  )
}

function RemoveBank({ item, onClose }: { item: PlaidItem; onClose: () => void }) {
  const remove = useRemoveBank()
  const run = (keep_history: boolean) =>
    remove.mutate({ id: item.id, keep_history, only_here: !item.readable }, { onSuccess: onClose })
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Remove ${item.institution_name}?`}
      description={
        item.readable
          ? "Tally stops updating it and its accounts leave your net worth from today. This can't be undone, and the Plaid connection stays used up."
          : "Its saved connection can't be read, most likely because TOKEN_ENCRYPTION_KEY in .env changed. Tally can forget it here, but can't tell Plaid to stop."
      }
    >
      <div className="space-y-4">
        <FormError error={remove.error} />
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" pending={remove.isPending} onClick={() => run(true)}>
            Remove and keep its history
          </Button>
          <Button variant="danger" pending={remove.isPending} onClick={() => run(false)}>
            Remove and hide its history
          </Button>
        </div>
        <p className="text-sm text-muted">
          Hide the history if you plan to connect this bank again, so nothing counts twice.
        </p>
        {!IS_STATIC_DEMO && !item.readable && (
          <p className="text-sm text-muted">
            To end the access itself, use your bank's website or{' '}
            <a href="https://my.plaid.com" target="_blank" rel="noreferrer" className="text-link">
              my.plaid.com
            </a>
            .
          </p>
        )}
      </div>
    </Dialog>
  )
}

function countsOf({ added, modified, removed }: SyncRun): string {
  const counts = [
    added && `${added} added`,
    modified && `${modified} changed`,
    removed && `${removed} removed`,
  ].filter(Boolean)
  return counts.join(', ') || 'Nothing new'
}

function RecentRuns({ items }: { items: PlaidItem[] }) {
  const runs = useQuery(syncRunsQuery)
  const undo = useUndoImport()
  const { data = [] } = runs
  if (!runs.data && runs.error) {
    return (
      <Section title="Sync and import history">
        <QueryState query={runs}>{() => null}</QueryState>
      </Section>
    )
  }
  if (data.length === 0) return null
  const bankName = (id: number | null) =>
    items.find((item) => item.id === id)?.institution_name ?? null
  return (
    <Disclosure
      title="Sync and import history"
      open={data[0]?.status === 'failed'}
      className="border-t border-line pt-1"
    >
      <ul className="rows text-sm">
        {data
          .filter((run, index) => index < 8 || run.can_undo)
          .map((run) => (
            <li
              key={run.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-0.5 px-3 py-2.5"
            >
              <span>
                {bankName(run.plaid_item_id) ?? (run.kind === 'csv' ? 'CSV import' : 'Bank sync')}
              </span>
              <span className={cn('flex-1', run.status === 'failed' ? 'text-over' : 'text-muted')}>
                {run.status === 'failed'
                  ? `Failed. ${run.error ?? ''}`
                  : run.status === 'running'
                    ? 'In progress'
                    : countsOf(run)}
              </span>
              <time dateTime={run.started_at} className="text-muted">
                {formatTime(run.started_at)}
              </time>
              {run.can_undo && (
                <ConfirmButton
                  size="sm"
                  label="Undo import"
                  keepLabel="Keep it"
                  pending={undo.isPending && undo.variables === run.id}
                  onConfirm={() => undo.mutate(run.id)}
                />
              )}
            </li>
          ))}
      </ul>
    </Disclosure>
  )
}
