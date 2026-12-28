import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { CaretRight } from '@phosphor-icons/react'
import { spendingReportQuery } from '@/api/queries'
import { useSession } from '@/api/session'
import type { SpendingReport, SpendingRow } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { PageHeader } from '@/components/PageHeader'
import { Empty, QueryState } from '@/components/QueryState'
import { Select } from '@/components/ui/select'
import { cn } from '@/lib/cn'
import { formatMonth, formatShortMonth, monthOf, monthRange } from '@/lib/dates'
import { formatDollars, formatMoney, isZero } from '@/lib/money'
import { monthsIn, readSpendingRange, type SpendingRange } from '@/lib/spending'

const route = getRouteApi('/spending')

const RANGES: { value: SpendingRange; label: string }[] = [
  { value: '6-months', label: 'Last 6 months' },
  { value: '12-months', label: 'Last 12 months' },
  { value: 'this-year', label: 'This year' },
  { value: 'last-year', label: 'Last year' },
]

export function SpendingPage() {
  const current = monthOf(useSession().today)
  const { range = '6-months' } = readSpendingRange(route.useSearch())
  const navigate = route.useNavigate()
  const { from, to } = monthsIn(range, current)
  const query = useQuery({ ...spendingReportQuery(from, to), placeholderData: keepPreviousData })
  return (
    <>
      <PageHeader
        title="Spending by month"
        description="Averages leave out the current month. Select an amount to see what's in it."
      >
        <Select
          aria-label="Months to show"
          value={range}
          options={RANGES}
          onChange={(next) =>
            void navigate({ search: next === '6-months' ? {} : { range: next }, replace: true })
          }
        />
      </PageHeader>
      <QueryState query={query}>
        {(report) =>
          report.rows.length === 0 ? (
            <Empty title="Nothing was spent in these months" />
          ) : (
            <>
              <MonthTable report={report} />
              <MonthList report={report} />
            </>
          )
        }
      </QueryState>
    </>
  )
}

const nameOf = ({ category }: SpendingRow) => category?.name ?? 'Uncategorized'

/** A category first used in the current month has no average worth showing. */
const hasAverage = (row: SpendingRow): row is SpendingRow & { average: string } =>
  row.average !== null && !isZero(row.average)

/** The transactions behind a row, over one month or all of them. */
const searchFor = ({ category }: SpendingRow, first: string, last = first) => ({
  category: category?.id ?? ('none' as const),
  from: monthRange(first).from,
  to: monthRange(last).to,
})

const span = ({ months }: SpendingReport) =>
  [months[0] ?? '', months[months.length - 1] ?? ''] as const

const cell = 'px-3 text-right'

function MonthTable({ report }: { report: SpendingReport }) {
  const { months, rows, spending, income } = report
  const summary = (label: string, row: SpendingRow) => (
    <tr className="border-t border-line first:border-t-0">
      <th scope="row" className="sticky left-0 bg-canvas py-2.5 pr-3 text-left font-semibold">
        {label}
      </th>
      {row.amounts.map((amount, index) => (
        <td key={months[index]} className={cell} title={formatMoney(amount)}>
          {formatDollars(amount)}
        </td>
      ))}
      <td className={cn(cell, 'font-semibold')}>{formatDollars(row.total)}</td>
      <td className={cn(cell, 'pr-0 font-semibold')}>
        {row.average === null ? '' : formatDollars(row.average)}
      </td>
    </tr>
  )
  return (
    <div
      role="region"
      aria-label="Spending by month"
      tabIndex={0}
      className="overflow-x-auto max-md:hidden"
    >
      <table className="figures w-full text-sm">
        <thead className="text-muted">
          <tr>
            <th scope="col" className="sticky left-0 bg-canvas pb-2 text-left font-medium">
              Category
            </th>
            {months.map((month, index) => (
              <th key={month} scope="col" className={cn(cell, 'pb-2 font-medium')}>
                {formatShortMonth(month)}
                {(index === 0 || month.endsWith('-01')) && (
                  <span className="block text-xs font-normal">{month.slice(0, 4)}</span>
                )}
              </th>
            ))}
            <th scope="col" className={cn(cell, 'pb-2 font-medium')}>
              Total
            </th>
            <th scope="col" className={cn(cell, 'pr-0 pb-2 font-medium')}>
              Average
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.category?.id ?? 'none'}
              className="group border-t border-line transition-colors duration-100 hover:bg-raised"
            >
              <th
                scope="row"
                className="sticky left-0 bg-canvas py-1.5 pr-3 text-left font-medium transition-colors duration-100 group-hover:bg-raised"
              >
                <Link
                  to="/activity"
                  search={searchFor(row, ...span(report))}
                  className="flex min-h-7 items-center gap-3 hover:underline"
                >
                  <CategoryIcon icon={row.category?.icon ?? null} className="size-[1.375rem]" />
                  <span className="max-w-44 truncate">{nameOf(row)}</span>
                </Link>
              </th>
              {row.amounts.map((amount, index) => {
                const month = months[index] ?? ''
                return (
                  <td key={month} className={cell}>
                    {Number(amount) === 0 ? (
                      <span className="text-muted" aria-label="Nothing">
                        –
                      </span>
                    ) : (
                      <Link
                        to="/activity"
                        search={searchFor(row, month)}
                        aria-label={`${nameOf(row)}, ${formatMonth(month)}: ${formatMoney(amount)}`}
                        title={formatMoney(amount)}
                        className="hover:underline"
                      >
                        {formatDollars(amount)}
                      </Link>
                    )}
                  </td>
                )
              })}
              <td className={cn(cell, 'font-medium')}>{formatDollars(row.total)}</td>
              <td className={cn(cell, 'pr-0 text-muted')}>
                {hasAverage(row) && formatDollars(row.average)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-line">
          {summary('All spending', spending)}
          {summary('Income', income)}
        </tfoot>
      </table>
    </div>
  )
}

/** The same numbers for narrow screens. Each category opens to show its months. */
function MonthList({ report }: { report: SpendingReport }) {
  const { months, rows, spending, income } = report
  const figures = (row: SpendingRow) => (
    <span className="figures text-right">
      <span className="block font-medium">{formatDollars(row.total)}</span>
      {hasAverage(row) && (
        <span className="block text-muted">{formatDollars(row.average)} a month</span>
      )}
    </span>
  )
  return (
    <div className="text-sm md:hidden">
      <dl className="mb-4 space-y-2">
        {[
          { label: 'All spending', row: spending },
          { label: 'Income', row: income },
        ].map(({ label, row }) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="font-semibold">{label}</dt>
            <dd>{figures(row)}</dd>
          </div>
        ))}
      </dl>
      <ul className="border-t border-line">
        {rows.map((row) => (
          <li key={row.category?.id ?? 'none'} className="border-b border-line">
            <details className="group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 py-2 [&::-webkit-details-marker]:hidden">
                <CategoryIcon icon={row.category?.icon ?? null} className="size-[1.375rem]" />
                <span className="min-w-0 flex-1 truncate font-medium">{nameOf(row)}</span>
                {figures(row)}
                <CaretRight
                  className="size-3.5 text-muted transition-transform duration-150 group-open:rotate-90"
                  aria-hidden
                />
              </summary>
              <ul className="pb-2 pl-[2.125rem]">
                {months.map((month, index) => (
                  <li key={month}>
                    <Link
                      to="/activity"
                      search={searchFor(row, month)}
                      className="figures flex min-h-11 items-center justify-between rounded-md active:bg-raised"
                    >
                      <span className="text-muted">{formatMonth(month)}</span>
                      {formatMoney(row.amounts[index] ?? '0')}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </div>
  )
}
