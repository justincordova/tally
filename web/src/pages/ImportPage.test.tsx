import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { ImportInspection, ImportPreview, ImportResult } from '@/api/types'
import { failWith, type ApiCall, type Routes } from '@/test/api'
import { pick, renderRoute } from '@/test/render'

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
  money_out: '64.10',
  money_out_count: 1,
  money_in: '0.00',
  money_in_count: 0,
}

const imported: ImportResult = {
  run_id: 7,
  imported: 2,
  duplicates: 1,
  skipped: 0,
  uncategorized: 1,
}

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
  await pick(user, screen.getByLabelText(/^Date format/), 'DD/MM/YYYY')
  await pick(user, screen.getByLabelText('Amount'), 'Value')
  await pick(user, screen.getByLabelText('Spending appears as'), 'Positive numbers, like 12.50')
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
  expect(screen.getByRole('button', { name: 'Import 1 transaction' })).toBeDisabled()
  const decision = within(screen.getByRole('group', { name: /row 3, PAGE TURNER/ }))
  await user.click(decision.getByRole('radio', { name: 'Import' }))
  await user.click(screen.getByRole('button', { name: 'Import 2 transactions' }))

  expect(await screen.findByRole('heading', { name: '2 transactions imported' })).toBeVisible()
  const saved = api.callsTo('POST /imports')[0]
  expect(field(saved, 'mapping')).toEqual(mapping)
  expect(field(saved, 'decisions')).toEqual({ 'maybe-row': 'import' })
  expect(screen.getByRole('link', { name: 'See Everyday Checking activity' })).toHaveAttribute(
    'href',
    '/activity?account=1',
  )
  expect(screen.getByRole('link', { name: /^Choose (it|them)$/ })).toBeVisible()

  // A wrong file can be taken back.
  api.answer({ 'DELETE /imports/7': { deleted: 2 } })
  await user.click(screen.getByRole('button', { name: 'Undo this import' }))
  expect(api.callsTo('DELETE /imports/7')).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Undo this import' }))
  expect(await screen.findByLabelText(/^CSV file/)).toBeVisible()
  expect(screen.getByText('Import undone. 2 transactions removed.')).toBeVisible()
})

it('maps separate columns for money out and in', async () => {
  const { api, user } = await chooseFile()
  await pick(user, await screen.findByLabelText(/^Date format/), 'MM/DD/YYYY')
  await pick(user, screen.getByLabelText('Amounts are in'), 'Separate columns for money out and in')
  await pick(user, screen.getByLabelText('Money out'), 'Value')
  await pick(user, screen.getByLabelText('Money in'), 'Details')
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
  await pick(user, await screen.findByLabelText(/^Date format/), 'MM/DD/YYYY')
  await pick(user, screen.getByLabelText('Amount'), 'Value')
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  expect(await screen.findByRole('heading', { name: "1 row can't be read" })).toBeVisible()
  expect(screen.getByText('Row 2, Posted: "13/40/2026" is not a date.')).toBeVisible()
  expect(screen.queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Change the columns' }))
  expect(screen.getByLabelText(/^Date format/)).toHaveTextContent('MM/DD/YYYY')
  expect(screen.getByLabelText('Amount')).toHaveTextContent('Value')
})

it('can leave out rows it cannot read', async () => {
  const { api, user } = await chooseFile({
    'POST /imports/preview': {
      ...preview,
      rows: preview.rows.filter(({ status }) => status === 'new'),
      possible_duplicate_count: 0,
      errors: [{ row: 2, column: 'Posted', message: '"Pending" is not a date.' }],
      error_count: 1,
    },
  })
  await pick(user, await screen.findByLabelText(/^Date format/), 'MM/DD/YYYY')
  await pick(user, screen.getByLabelText('Amount'), 'Value')
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  await user.click(await screen.findByRole('button', { name: 'Leave it out' }))
  expect(screen.getByText(/1 row left out\./)).toBeVisible()
  await user.click(screen.getByRole('button', { name: /^Import \d/ }))
  await waitFor(() => expect(api.callsTo('POST /imports')).toHaveLength(1))
  expect(field(api.callsTo('POST /imports')[0], 'skip_unreadable')).toBe(true)
})

it('explains a file it cannot open', async () => {
  await chooseFile({ 'POST /imports/inspect': failWith(400, 'That file is empty.') })
  expect(await screen.findByRole('alert')).toHaveTextContent('That file is empty.')
  expect(screen.getByLabelText(/^CSV file/)).toBeEnabled()
})

it('keeps the choices about duplicates when the columns are changed', async () => {
  const [, maybe] = preview.rows
  if (!maybe) throw new Error('The preview has no possible duplicate.')
  const { api, user } = await chooseFile({
    'POST /imports/preview': {
      ...preview,
      rows: [maybe, { ...maybe, row: 5, fingerprint: 'other-row', description: 'CORNER CAFE' }],
      new_count: 0,
      duplicate_count: 0,
      possible_duplicate_count: 2,
    },
  })
  await pick(user, await screen.findByLabelText(/^Date format/), 'MM/DD/YYYY')
  await pick(user, screen.getByLabelText('Amount'), 'Value')
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  const first = () => within(screen.getByRole('group', { name: /row 3, PAGE TURNER/ }))
  await screen.findByRole('group', { name: /row 3/ })
  await user.click(first().getByRole('radio', { name: 'Import' }))
  await user.click(screen.getByRole('button', { name: 'Change the columns' }))
  await user.click(await screen.findByRole('button', { name: 'Preview' }))
  await screen.findByRole('group', { name: /row 3/ })
  expect(first().getByRole('radio', { name: 'Import' })).toBeChecked()

  await user.click(screen.getByRole('button', { name: 'Skip the rest' }))
  await user.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
  await waitFor(() => expect(api.callsTo('POST /imports')).toHaveLength(1))
  expect(field(api.callsTo('POST /imports')[0], 'decisions')).toEqual({
    'maybe-row': 'import',
    'other-row': 'skip',
  })
})

it('sends no choice about a row that stopped being a duplicate', async () => {
  const { api, user } = await chooseFile()
  await pick(user, await screen.findByLabelText(/^Date format/), 'MM/DD/YYYY')
  await pick(user, screen.getByLabelText('Amount'), 'Value')
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  await user.click(await screen.findByRole('button', { name: 'Skip all' }))
  await user.click(screen.getByRole('button', { name: 'Change the columns' }))
  const rows = preview.rows.filter(({ status }) => status === 'new')
  api.answer({ 'POST /imports/preview': { ...preview, rows, possible_duplicate_count: 0 } })
  await user.click(await screen.findByRole('button', { name: 'Preview' }))
  await user.click(await screen.findByRole('button', { name: 'Import 1 transaction' }))
  await waitFor(() => expect(api.callsTo('POST /imports')).toHaveLength(1))
  expect(field(api.callsTo('POST /imports')[0], 'decisions')).toEqual({})
})

it('goes straight to the preview when the columns are known from last time', async () => {
  const saved = { date_format: 'DD/MM/YYYY', amount_column: 'Value' } as const
  const mapping = { ...inspection.suggested_mapping, ...saved } as ImportInspection['saved_mapping']
  const { api, user } = await chooseFile({
    'POST /imports/inspect': { ...inspection, saved_mapping: mapping },
  })
  await user.click(await screen.findByRole('button', { name: 'Change the columns' }))
  expect(await screen.findByText(/3 rows found/)).toBeVisible()
  expect(api.callsTo('POST /imports/preview')).toHaveLength(1)
})
