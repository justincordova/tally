import { screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { ImportInspection, ImportPreview, ImportResult } from '@/api/types'
import { failWith, type ApiCall, type Routes } from '@/test/api'
import { renderRoute } from '@/test/render'

const inspection: ImportInspection = {
  headers: ['Posted', 'Details', 'Value'],
  sample_rows: [['03/04/2026', 'GREEN MARKET', '-64.10']],
  row_count: 3,
  date_formats: ['MM/DD/YYYY', 'DD/MM/YYYY'],
  saved_mapping: null,
  suggested_mapping: {
    date_column: 'Posted',
    date_format: null,
    description_column: 'Details',
    merchant_column: null,
    amount_column: null,
    sign: 'negative_is_out',
    debit_column: null,
    credit_column: null,
    decimal_separator: '.',
  },
}

const previewRow = (fields: Partial<ImportPreview['rows'][number]>) => ({
  row: 2,
  date: '2026-04-03',
  amount: '-64.10',
  description: 'GREEN MARKET',
  merchant: null,
  fingerprint: 'new-row',
  status: 'new' as const,
  matches: [],
  ...fields,
})

const preview: ImportPreview = {
  rows: [
    previewRow({}),
    previewRow({
      row: 3,
      fingerprint: 'maybe-row',
      amount: '-18.00',
      description: 'PAGE TURNER',
      status: 'possible_duplicate',
      matches: [
        { transaction_id: 9, date: '2026-04-02', amount: '-18.00', description: 'Page Turner' },
      ],
    }),
    previewRow({ row: 4, fingerprint: 'old-row', status: 'duplicate' }),
  ],
  errors: [],
  error_count: 0,
  new_count: 1,
  duplicate_count: 1,
  possible_duplicate_count: 1,
}

const imported: ImportResult = { imported: 2, duplicates: 1, skipped: 0 }

const csv = new File(['Posted,Details,Value\n'], 'april.csv', { type: 'text/csv' })
const field = (call: ApiCall | undefined, name: string) =>
  JSON.parse(String((call?.body as FormData).get(name)))

async function chooseFile(routes: Routes = {}) {
  const page = renderRoute('/accounts/1/import', {
    'POST /imports/inspect': inspection,
    'POST /imports/preview': preview,
    'POST /imports': imported,
    ...routes,
  })
  await page.user.upload(await screen.findByLabelText(/^CSV file/), csv)
  return page
}

it('goes from a file to saved transactions', async () => {
  const { api, user } = await chooseFile()
  expect(await screen.findByText(/3 rows found/)).toBeVisible()
  expect(screen.getByRole('cell', { name: 'GREEN MARKET' })).toBeVisible()
  const upload = api.callsTo('POST /imports/inspect')[0]?.body as FormData
  expect(upload.get('account_id')).toBe('1')
  expect(upload.get('file')).toHaveProperty('name', 'april.csv')

  // Nothing is sent until the columns Tally couldn't guess are chosen.
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  expect(api.callsTo('POST /imports/preview')).toEqual([])
  await user.selectOptions(screen.getByLabelText(/^Date format/), 'DD/MM/YYYY')
  await user.selectOptions(screen.getByLabelText('Amount'), 'Value')
  await user.selectOptions(screen.getByLabelText('Spending appears as'), 'positive_is_out')
  await user.click(screen.getByRole('button', { name: 'Preview' }))

  expect(await screen.findByText('1 new, 1 already in Tally, 1 to decide.')).toBeVisible()
  const mapping = {
    date_column: 'Posted',
    date_format: 'DD/MM/YYYY',
    description_column: 'Details',
    merchant_column: null,
    amount_column: 'Value',
    debit_column: null,
    credit_column: null,
    sign: 'positive_is_out',
    decimal_separator: '.',
  }
  expect(field(api.callsTo('POST /imports/preview')[0], 'mapping')).toEqual(mapping)
  expect(screen.getByRole('row', { name: 'Apr 3, 2026 GREEN MARKET $64.10' })).toBeVisible()

  expect(screen.getByText('Matches Page Turner on Apr 2, 2026')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Import 1' })).toBeDisabled()
  const decision = within(screen.getByRole('group', { name: /row 3, PAGE TURNER/ }))
  await user.click(decision.getByRole('radio', { name: 'Import' }))
  await user.click(screen.getByRole('button', { name: 'Import 2' }))

  expect(await screen.findByRole('heading', { name: '2 transactions imported' })).toBeVisible()
  const saved = api.callsTo('POST /imports')[0]
  expect(field(saved, 'mapping')).toEqual(mapping)
  expect(field(saved, 'decisions')).toEqual({ 'maybe-row': 'import' })
  expect(screen.getByRole('link', { name: 'See Everyday Checking activity' })).toHaveAttribute(
    'href',
    '/activity?account=1',
  )
})

it('maps separate columns for money out and in', async () => {
  const { api, user } = await chooseFile()
  await user.selectOptions(await screen.findByLabelText(/^Date format/), 'MM/DD/YYYY')
  await user.selectOptions(screen.getByLabelText('Amounts are in'), 'two')
  await user.selectOptions(screen.getByLabelText('Money out'), 'Value')
  await user.selectOptions(screen.getByLabelText('Money in'), 'Details')
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  await screen.findByText(/1 to decide/)
  expect(field(api.callsTo('POST /imports/preview')[0], 'mapping')).toMatchObject({
    amount_column: null,
    debit_column: 'Value',
    credit_column: 'Details',
  })
})

it('names the rows it cannot read and keeps the choices for another try', async () => {
  const { user } = await chooseFile({
    'POST /imports/preview': {
      ...preview,
      rows: [],
      errors: [{ row: 2, column: 'Posted', message: '"13/40/2026" is not a date.' }],
      error_count: 1,
    },
  })
  await user.selectOptions(await screen.findByLabelText(/^Date format/), 'MM/DD/YYYY')
  await user.selectOptions(screen.getByLabelText('Amount'), 'Value')
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  expect(await screen.findByRole('heading', { name: "1 row can't be read" })).toBeVisible()
  expect(screen.getByText('Row 2, Posted: "13/40/2026" is not a date.')).toBeVisible()
  expect(screen.queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Change the columns' }))
  expect(screen.getByLabelText(/^Date format/)).toHaveValue('MM/DD/YYYY')
  expect(screen.getByLabelText('Amount')).toHaveValue('Value')
})

it('explains a file it cannot open', async () => {
  await chooseFile({ 'POST /imports/inspect': failWith(400, 'That file is empty.') })
  expect(await screen.findByRole('alert')).toHaveTextContent('That file is empty.')
  expect(screen.getByLabelText(/^CSV file/)).toBeEnabled()
})
