import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { CaretLeft } from '@phosphor-icons/react'
import { request } from '@/api/client'
import { accountsQuery, useImport } from '@/api/queries'
import type { Account, CsvMapping, ImportInspection, ImportPreview } from '@/api/types'
import { MappingForm } from '@/components/import/MappingForm'
import { Preview } from '@/components/import/Preview'
import { StepHeading } from '@/components/import/StepHeading'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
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
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted transition-colors hover:text-ink"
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

function ImportSteps({ account }: { account: Account }) {
  const [file, setFile] = useState<File | null>(null)
  const [mapping, setMapping] = useState<CsvMapping | null>(null)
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
    inspect.reset()
    preview.reset()
    save.reset()
  }

  if (result) {
    return (
      <section className="card max-w-2xl space-y-4 p-6">
        <StepHeading className="text-lg">
          {result.imported === 1 ? '1 transaction' : `${result.imported} transactions`} imported
        </StepHeading>
        <p className="text-muted">
          {result.duplicates} already in Tally, {result.skipped} skipped.
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <Link to="/activity" search={{ account: account.id }} className="text-link">
            See {account.name} activity
          </Link>
          <Button variant="outline" onClick={restart}>
            Import another file
          </Button>
        </div>
      </section>
    )
  }

  if (file && mapping && preview.data) {
    return (
      <Preview
        preview={preview.data}
        saving={save.isPending}
        error={save.error}
        onBack={() => {
          preview.reset()
          save.reset()
        }}
        onSave={(decisions) => save.mutate(toForm(file, account.id, { mapping, decisions }))}
      />
    )
  }

  if (file && inspect.data) {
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
          disabled={inspect.isPending}
          className="block w-full cursor-pointer rounded-xl border border-dashed border-field bg-canvas p-5 text-sm text-muted transition-colors duration-150 file:mr-4 file:h-9 file:cursor-pointer file:rounded-md file:border-0 file:bg-accent file:px-4 file:font-medium file:text-on-accent hover:border-accent"
          onChange={(event) => {
            const chosen = event.target.files?.[0]
            if (!chosen) return
            // Lets the same file be chosen again after fixing it.
            event.target.value = ''
            setFile(chosen)
            inspect.mutate(chosen)
          }}
        />
      </Field>
      <FormError error={inspect.error} />
    </div>
  )
}
