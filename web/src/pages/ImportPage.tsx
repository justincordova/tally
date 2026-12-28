import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { CaretLeft } from '@phosphor-icons/react'
import { request } from '@/api/client'
import { accountsQuery, useImport } from '@/api/queries'
import type { Account, CsvMapping, ImportInspection, ImportPreview } from '@/api/types'
import { Imported } from '@/components/import/Imported'
import { MappingForm } from '@/components/import/MappingForm'
import { Preview, type Decisions } from '@/components/import/Preview'
import { StepHeading } from '@/components/import/StepHeading'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Field, FormError } from '@/components/ui/field'

const route = getRouteApi('/accounts/$accountId/import')

function toForm(file: File, accountId: number, extra: Record<string, unknown> = {}): FormData {
  const form = new FormData()
  form.set('file', file)
  form.set('account_id', String(accountId))
  for (const [key, value] of Object.entries(extra)) form.set(key, JSON.stringify(value))
  return form
}

export function ImportPage() {
  const { accountId } = route.useParams()
  const accounts = useQuery(accountsQuery)
  return (
    <>
      <Link
        to="/accounts"
        className="mb-3 inline-flex items-center gap-1 pointer-coarse:py-3 text-sm text-muted transition-colors hover:text-ink"
      >
        <CaretLeft className="size-4" aria-hidden />
        Accounts
      </Link>
      <PageHeader title="Import a CSV file" />
      <QueryState query={accounts}>
        {(rows) => {
          const account = rows.find(({ id }) => String(id) === accountId)
          if (!account || account.plaid_item_id !== null) {
            return (
              <p>
                CSV files can only go into an account you added yourself.{' '}
                <Link to="/accounts" className="text-link">
                  Go to Accounts
                </Link>
              </p>
            )
          }
          return <ImportSteps account={account} />
        }}
      </QueryState>
    </>
  )
}

/** Changing the columns can settle some duplicates, and Tally rejects choices about other rows. */
const decisionsFor = ({ rows }: ImportPreview, decisions: Decisions): Decisions =>
  Object.fromEntries(
    rows.flatMap(({ status, fingerprint }) => {
      const choice = decisions[fingerprint]
      return status === 'possible_duplicate' && choice ? [[fingerprint, choice]] : []
    }),
  )

function ImportSteps({ account }: { account: Account }) {
  const [file, setFile] = useState<File | null>(null)
  const [mapping, setMapping] = useState<CsvMapping | null>(null)
  // Kept here, so going back to change the columns doesn't lose them.
  const [decisions, setDecisions] = useState<Decisions>({})
  const inspect = useMutation({
    meta: { showsOwnError: true },
    mutationFn: (chosen: File) =>
      request<ImportInspection>('POST', '/imports/inspect', { body: toForm(chosen, account.id) }),
  })
  const preview = useMutation({
    meta: { showsOwnError: true },
    mutationFn: (input: { file: File; mapping: CsvMapping }) =>
      request<ImportPreview>('POST', '/imports/preview', {
        body: toForm(input.file, account.id, { mapping: input.mapping }),
      }),
  })
  const save = useImport()
  const result = save.data

  function restart() {
    setFile(null)
    setMapping(null)
    setDecisions({})
    inspect.reset()
    preview.reset()
    save.reset()
  }

  if (result) return <Imported account={account} result={result} onRestart={restart} />

  if (file && mapping && preview.data) {
    return (
      <Preview
        preview={preview.data}
        currency={account.currency}
        saving={save.isPending}
        error={save.error}
        decisions={decisions}
        onDecide={setDecisions}
        onBack={() => {
          preview.reset()
          save.reset()
        }}
        onSave={() =>
          save.mutate(
            toForm(file, account.id, {
              mapping,
              decisions: decisionsFor(preview.data, decisions),
              // The preview only offers saving past unreadable rows once they've been shown.
              skip_unreadable: preview.data.error_count > 0,
            }),
          )
        }
      />
    )
  }

  // Columns saved from an earlier file go straight to the preview, which can change them.
  const skipping = preview.isPending && mapping === inspect.data?.saved_mapping
  const reading = inspect.isPending || skipping

  if (file && inspect.data && !skipping) {
    return (
      <MappingForm
        inspection={inspect.data}
        initial={mapping}
        busy={preview.isPending}
        error={preview.error}
        onBack={restart}
        onSubmit={(next) => {
          setMapping(next)
          preview.mutate({ file, mapping: next })
        }}
      />
    )
  }

  return (
    <div className="card max-w-2xl space-y-4 p-6">
      <StepHeading>Choose a file</StepHeading>
      <p>
        Download a CSV file from your bank and choose it here to add it to{' '}
        <span className="font-medium">{account.name}</span>. You'll check everything before it's
        saved.
      </p>
      <Field label="CSV file" hint="Up to 5 MB. Importing the same file twice adds nothing.">
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={reading}
          className="block w-full cursor-pointer rounded-xl border border-dashed border-field bg-canvas p-5 text-sm text-muted transition-colors duration-150 file:mr-4 file:h-9 file:cursor-pointer file:rounded-md file:border-0 file:bg-accent file:px-4 file:font-medium file:text-on-accent hover:border-accent"
          onChange={(event) => {
            const chosen = event.target.files?.[0]
            if (!chosen) return
            // Lets the same file be chosen again after fixing it.
            event.target.value = ''
            setFile(chosen)
            inspect.mutate(chosen, {
              onSuccess: ({ saved_mapping: saved }) => {
                if (!saved) return
                setMapping(saved)
                preview.mutate({ file: chosen, mapping: saved })
              },
            })
          }}
        />
      </Field>
      <p role="status" className="text-sm text-muted empty:hidden">
        {reading && 'Reading the file'}
      </p>
      <FormError error={inspect.error} />
    </div>
  )
}
