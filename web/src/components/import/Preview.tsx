import { useState } from 'react'
import type { ImportPreview } from '@/api/types'
import { Amount } from '@/components/Amount'
import { StepHeading } from '@/components/import/StepHeading'
import { Table } from '@/components/import/Table'
import { Button } from '@/components/ui/button'
import { FormError } from '@/components/ui/field'
import { formatFullDay } from '@/lib/dates'
import { formatMoney } from '@/lib/money'

export type Decisions = Record<string, 'import' | 'skip'>

interface PreviewProps {
  preview: ImportPreview
  currency: string
  saving: boolean
  error: Error | null
  decisions: Decisions
  onDecide: (decisions: Decisions) => void
  onBack: () => void
  onSave: () => void
}

const ROWS_SHOWN = 100

export function Preview(props: PreviewProps) {
  const { preview, currency, saving, error, decisions, onDecide, onBack, onSave } = props
  const [showAll, setShowAll] = useState(false)
  const [leavesOut, setLeavesOut] = useState(false)
  const uncertain = preview.rows.filter(({ status }) => status === 'possible_duplicate')
  const fresh = preview.rows.filter(({ status }) => status === 'new')
  const undecided = uncertain.filter(({ fingerprint }) => !decisions[fingerprint]).length

  /** Leaves the choices already made alone. */
  function decideRest(choice: 'import' | 'skip') {
    const rest = uncertain.map(({ fingerprint }) => [fingerprint, choice])
    onDecide({ ...Object.fromEntries(rest), ...decisions })
  }

  const total =
    fresh.length + uncertain.filter(({ fingerprint }) => decisions[fingerprint] === 'import').length

  const unreadable = preview.error_count === 1 ? '1 row' : `${preview.error_count} rows`

  if (preview.error_count > 0 && !leavesOut) {
    return (
      <section className="space-y-4">
        <StepHeading>{unreadable} can't be read</StepHeading>
        <p className="text-sm text-muted">
          {preview.rows.length > 0
            ? 'Nothing is saved yet. Banks sometimes add rows for totals or pending charges, which you can leave out.'
            : 'Nothing was saved. This is often a wrong column or date format.'}
        </p>
        <ul className="rows text-sm">
          {preview.errors.slice(0, 20).map(({ row, column, message }, index) => (
            <li key={index} className="px-3 py-2.5">
              Row {row}
              {column && `, ${column}`}: {message}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onBack}>Change the columns</Button>
          {preview.rows.length > 0 && (
            <Button variant="outline" onClick={() => setLeavesOut(true)}>
              Leave {preview.error_count === 1 ? 'it' : 'them'} out
            </Button>
          )}
        </div>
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
          {leavesOut && ` ${unreadable} left out.`}
        </p>
        {fresh.length > 0 && (
          <p className="figures mt-1 text-sm text-muted">
            New rows: {preview.money_out_count} out,{' '}
            {formatMoney(preview.money_out, { absolute: true }, currency)}, and{' '}
            {preview.money_in_count} in, {formatMoney(preview.money_in, {}, currency)}. If out and
            in look swapped, change the columns.
          </p>
        )}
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
            {undecided > 0 && (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => decideRest('import')}>
                  {undecided < uncertain.length ? 'Import the rest' : 'Import all'}
                </Button>
                <Button variant="outline" size="sm" onClick={() => decideRest('skip')}>
                  {undecided < uncertain.length ? 'Skip the rest' : 'Skip all'}
                </Button>
              </div>
            )}
          </div>
          <ul className="rows text-sm">
            {uncertain.map((row) => (
              <li
                key={row.fingerprint}
                className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-3"
              >
                <div className="min-w-0 flex-1 basis-60">
                  <p className="truncate font-medium">{row.merchant || row.description}</p>
                  <p>
                    {formatFullDay(row.date)}, <Amount value={row.amount} currency={currency} />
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
                    <label
                      key={choice}
                      className="flex min-h-8 items-center pointer-coarse:min-h-11 gap-2"
                    >
                      <input
                        type="radio"
                        name={row.fingerprint}
                        className="size-4 accent-accent"
                        checked={decisions[row.fingerprint] === choice}
                        onChange={() => onDecide({ ...decisions, [row.fingerprint]: choice })}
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
          <Table
            label="New transactions"
            headers={['Date', 'Description', 'Amount']}
            amounts="Amount"
          >
            {fresh.slice(0, showAll ? undefined : ROWS_SHOWN).map((row) => (
              <tr key={row.fingerprint} className="border-t border-line">
                <td className="px-3 py-2 whitespace-nowrap">{formatFullDay(row.date)}</td>
                <td className="max-w-80 truncate px-3 py-2">{row.merchant || row.description}</td>
                <td className="px-3 py-2 text-right">
                  <Amount value={row.amount} currency={currency} />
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
        <Button disabled={undecided > 0 || total === 0} pending={saving} onClick={onSave}>
          {saving
            ? 'Importing'
            : `Import ${total === 1 ? '1 transaction' : `${total} transactions`}`}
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
