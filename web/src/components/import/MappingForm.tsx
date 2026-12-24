import { useState, type FormEvent } from 'react'
import type { CsvMapping, ImportInspection } from '@/api/types'
import { StepHeading } from '@/components/import/StepHeading'
import { Table } from '@/components/import/Table'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Select } from '@/components/ui/select'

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

interface MappingFormProps {
  inspection: ImportInspection
  initial: CsvMapping | null
  busy: boolean
  error: Error | null
  onBack: () => void
  onSubmit: (mapping: CsvMapping) => void
}

export function MappingForm({
  inspection,
  initial,
  busy,
  error,
  onBack,
  onSubmit,
}: MappingFormProps) {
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
          {inspection.row_count === 1 ? '1 row' : `${inspection.row_count} rows`} found.{' '}
          {saved_mapping
            ? 'These are the choices you used last time.'
            : 'Tally filled in what it could. Check it against the first rows below.'}
        </p>
        <Table label="First rows of the file" headers={headers}>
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
        <Button type="submit" pending={busy}>
          {busy ? 'Checking' : 'Preview'}
        </Button>
        <Button variant="outline" onClick={onBack}>
          Choose another file
        </Button>
      </div>
    </form>
  )
}
