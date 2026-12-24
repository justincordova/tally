import { useState } from 'react'
import type { ImportPreview } from '@/api/types'
import { Amount } from '@/components/Amount'
import { StepHeading } from '@/components/import/StepHeading'
import { Table } from '@/components/import/Table'
import { Button } from '@/components/ui/button'
import { FormError } from '@/components/ui/field'
import { formatFullDay } from '@/lib/dates'

export type Decisions = Record<string, 'import' | 'skip'>

interface PreviewProps {
  preview: ImportPreview
  saving: boolean
  error: Error | null
  onBack: () => void
  onSave: (decisions: Decisions) => void
}

const ROWS_SHOWN = 100

export function Preview({ preview, saving, error, onBack, onSave }: PreviewProps) {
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
