import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { CaretLeft } from '@phosphor-icons/react'
import { request } from '@/api/client'
import { accountsQuery, useImport } from '@/api/queries'
import type {
  Account,
  CsvMapping,
  ImportInspection,
  ImportPreview,
  ImportResult,
} from '@/api/types'
import { Amount } from '@/components/Amount'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Select } from '@/components/ui/select'
import { cn } from '@/lib/cn'
import { formatFullDay } from '@/lib/dates'

const route = getRouteApi('/accounts/$accountId/import')

const DATE_FORMATS: CsvMapping['date_format'][] = [
  'MM/DD/YYYY',
  'MM/DD/YY',
  'MM-DD-YYYY',
  'DD/MM/YYYY',
  'DD/MM/YY',
  'DD-MM-YYYY',
  'DD.MM.YYYY',
  'YYYY-MM-DD',
  'YYYY-MM-DD HH:MM:SS',
  'YYYY/MM/DD',
  'YYYYMMDD',
  'MMM DD, YYYY',
  'DD MMM YYYY',
]

type Decisions = Record<string, 'import' | 'skip'>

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
                <Link to="/accounts" className="text-accent underline underline-offset-2">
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
  const result = save.data as ImportResult | undefined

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
          <Link
            to="/activity"
            search={{ account: account.id }}
            className="font-medium text-accent underline underline-offset-2"
          >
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

interface MappingFormProps {
  inspection: ImportInspection
  initial: CsvMapping | null
  busy: boolean
  error: Error | null
  onBack: () => void
  onSubmit: (mapping: CsvMapping) => void
}

function MappingForm({ inspection, initial, busy, error, onBack, onSubmit }: MappingFormProps) {
  const { headers, sample_rows, saved_mapping, suggested_mapping } = inspection
  const start = initial ?? saved_mapping ?? suggested_mapping
  const [twoColumns, setTwoColumns] = useState(Boolean(start.debit_column || start.credit_column))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const read = (name: string) => String(form.get(name) ?? '') || null
    onSubmit({
      date_column: read('date_column') ?? '',
      date_format: read('date_format') as CsvMapping['date_format'],
      description_column: read('description_column') ?? '',
      merchant_column: read('merchant_column'),
      amount_column: twoColumns ? null : read('amount_column'),
      debit_column: twoColumns ? read('debit_column') : null,
      credit_column: twoColumns ? read('credit_column') : null,
      sign: (read('sign') ?? 'negative_is_out') as CsvMapping['sign'],
      decimal_separator: (read('decimal_separator') ?? '.') as CsvMapping['decimal_separator'],
    })
  }

  const column = (
    name: keyof CsvMapping,
    label: string,
    { optional, hint }: { optional?: string; hint?: string } = {},
  ) => (
    <Field label={label} hint={hint}>
      <Select
        name={name}
        defaultValue={start[name] ?? ''}
        required={!optional}
        placeholder={optional ?? 'Choose a column'}
        options={[
          ...(optional ? [{ value: '', label: optional }] : []),
          ...headers.map((header) => ({ value: header, label: header })),
        ]}
      />
    </Field>
  )

  return (
    <form onSubmit={submit} className="space-y-8">
      <section>
        <StepHeading className="mb-1">Match the columns</StepHeading>
        <p className="mb-4 text-sm text-muted">
          {inspection.row_count} rows found.{' '}
          {saved_mapping
            ? 'These are the choices you used last time.'
            : 'Tally filled in what it could. Check it against the first rows below.'}
        </p>
        <Table headers={headers}>
          {sample_rows.map((row, index) => (
            <tr key={index} className="border-t border-line">
              {headers.map((header, cell) => (
                <td key={header} className="max-w-60 truncate px-3 py-2">
                  {row[cell]}
                </td>
              ))}
            </tr>
          ))}
        </Table>
      </section>

      <div className="card grid max-w-3xl gap-4 p-5 sm:grid-cols-2">
        {column('date_column', 'Date')}
        <Field label="Date format" hint="Check that the day and month are the right way round.">
          <Select
            name="date_format"
            defaultValue={start.date_format ?? ''}
            required
            placeholder="Choose a format"
            options={DATE_FORMATS.map((format) => ({ value: format, label: format }))}
          />
        </Field>
        {column('description_column', 'Description')}
        {column('merchant_column', 'Merchant', { optional: 'Not in this file' })}
        <Field label="Amounts are in">
          <Select
            value={twoColumns ? 'two' : 'one'}
            onChange={(next) => setTwoColumns(next === 'two')}
            options={[
              { value: 'one', label: 'One column' },
              { value: 'two', label: 'Separate columns for money out and in' },
            ]}
          />
        </Field>
        {twoColumns ? (
          <>
            {column('debit_column', 'Money out')}
            {column('credit_column', 'Money in')}
          </>
        ) : (
          <>
            {column('amount_column', 'Amount')}
            <Field label="Spending appears as">
              <Select
                name="sign"
                defaultValue={start.sign}
                options={[
                  { value: 'negative_is_out', label: 'Negative numbers, like -12.50' },
                  { value: 'positive_is_out', label: 'Positive numbers, like 12.50' },
                ]}
              />
            </Field>
          </>
        )}
        <Field label="Decimals use">
          <Select
            name="decimal_separator"
            defaultValue={start.decimal_separator}
            options={[
              { value: '.', label: 'A point, like 1,234.50' },
              { value: ',', label: 'A comma, like 1.234,50' },
            ]}
          />
        </Field>
      </div>
      <FormError error={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Checking' : 'Preview'}
        </Button>
        <Button variant="outline" onClick={onBack}>
          Choose another file
        </Button>
      </div>
    </form>
  )
}

interface PreviewProps {
  preview: ImportPreview
  saving: boolean
  error: Error | null
  onBack: () => void
  onSave: (decisions: Decisions) => void
}

const ROWS_SHOWN = 100

function Preview({ preview, saving, error, onBack, onSave }: PreviewProps) {
  const [decisions, setDecisions] = useState<Decisions>({})
  const [showAll, setShowAll] = useState(false)
  const uncertain = preview.rows.filter(({ status }) => status === 'possible_duplicate')
  const fresh = preview.rows.filter(({ status }) => status === 'new')
  const undecided = uncertain.filter(({ fingerprint }) => !decisions[fingerprint]).length
  const total =
    fresh.length + uncertain.filter(({ fingerprint }) => decisions[fingerprint] === 'import').length

  if (preview.error_count > 0) {
    return (
      <section className="space-y-4">
        <StepHeading>
          {preview.error_count === 1
            ? "1 row can't be read"
            : `${preview.error_count} rows can't be read`}
        </StepHeading>
        <p className="text-sm text-muted">
          Nothing was saved. This is often a wrong column or date format.
        </p>
        <ul className="rows text-sm">
          {preview.errors.slice(0, 20).map(({ row, column, message }, index) => (
            <li key={index} className="px-5 py-2.5">
              Row {row}
              {column && `, ${column}`}: {message}
            </li>
          ))}
        </ul>
        <Button onClick={onBack}>Change the columns</Button>
      </section>
    )
  }

  return (
    <div className="space-y-8">
      <div>
        <StepHeading className="mb-1">Check the import</StepHeading>
        <p>
          {preview.new_count} new, {preview.duplicate_count} already in Tally,{' '}
          {preview.possible_duplicate_count} to decide.
        </p>
      </div>
      {uncertain.length > 0 && (
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Possible duplicates</h2>
              <p className="text-sm text-muted">
                Same amount as something already here, within three days.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setDecisions(
                  Object.fromEntries(uncertain.map(({ fingerprint }) => [fingerprint, 'skip'])),
                )
              }
            >
              Skip all
            </Button>
          </div>
          <ul className="rows text-sm">
            {uncertain.map((row) => (
              <li
                key={row.fingerprint}
                className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3"
              >
                <div className="min-w-0 flex-1 basis-60">
                  <p className="truncate font-medium">{row.merchant || row.description}</p>
                  <p>
                    {formatFullDay(row.date)}, <Amount value={row.amount} />
                  </p>
                  {row.matches.map((match) => (
                    <p key={match.transaction_id} className="truncate text-muted">
                      Matches {match.description} on {formatFullDay(match.date)}
                    </p>
                  ))}
                </div>
                <fieldset className="flex gap-4">
                  <legend className="sr-only">
                    What to do with row {row.row}, {row.description}
                  </legend>
                  {(['import', 'skip'] as const).map((choice) => (
                    <label key={choice} className="flex min-h-8 items-center gap-2">
                      <input
                        type="radio"
                        name={row.fingerprint}
                        className="size-4 accent-accent"
                        checked={decisions[row.fingerprint] === choice}
                        onChange={() => setDecisions({ ...decisions, [row.fingerprint]: choice })}
                      />
                      {choice === 'import' ? 'Import' : 'Skip'}
                    </label>
                  ))}
                </fieldset>
              </li>
            ))}
          </ul>
        </section>
      )}
      {fresh.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">New transactions</h2>
          <Table headers={['Date', 'Description', 'Amount']} amounts="Amount">
            {fresh.slice(0, showAll ? undefined : ROWS_SHOWN).map((row) => (
              <tr key={row.fingerprint} className="border-t border-line">
                <td className="px-3 py-2 whitespace-nowrap">{formatFullDay(row.date)}</td>
                <td className="max-w-80 truncate px-3 py-2">{row.merchant || row.description}</td>
                <td className="px-3 py-2 text-right">
                  <Amount value={row.amount} />
                </td>
              </tr>
            ))}
          </Table>
          {fresh.length > ROWS_SHOWN && !showAll && (
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setShowAll(true)}>
              Show all {fresh.length}
            </Button>
          )}
        </section>
      )}
      <FormError error={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={saving || undecided > 0 || total === 0} onClick={() => onSave(decisions)}>
          {saving ? 'Importing' : `Import ${total}`}
        </Button>
        <Button variant="outline" onClick={onBack}>
          Change the columns
        </Button>
        {undecided > 0 && (
          <p className="text-sm text-muted">
            Decide on {undecided} possible {undecided === 1 ? 'duplicate' : 'duplicates'} first.
          </p>
        )}
        {total === 0 && undecided === 0 && (
          <p className="text-sm text-muted">There is nothing new in this file.</p>
        )}
      </div>
    </div>
  )
}

interface TableProps {
  headers: string[]
  /** The column with amounts lined up on the right. */
  amounts?: string
  children: ReactNode
}

function Table({ headers, amounts, children }: TableProps) {
  return (
    <div className="figures card overflow-x-auto" tabIndex={0}>
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            {headers.map((header) => (
              <th
                key={header}
                scope="col"
                className={cn(
                  'px-3 py-2 font-medium whitespace-nowrap text-muted',
                  header === amounts && 'text-right',
                )}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

/** Takes focus when its step replaces another, so the keyboard and screen readers follow along. */
function StepHeading({ className, children }: { className?: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus()
  }, [])
  return (
    <h2 ref={heading} tabIndex={-1} className={cn('font-semibold outline-none', className)}>
      {children}
    </h2>
  )
}
