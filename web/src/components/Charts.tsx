import type { ReactNode } from 'react'
import {
  Area,
  AreaChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts'
import type { Dashboard } from '@/api/types'
import { formatDay, formatFullDay, formatMonth, formatShortMonth } from '@/lib/dates'
import { formatMoney } from '@/lib/money'

const axis = {
  tickLine: false,
  axisLine: false,
  tick: { fill: 'var(--color-muted)', fontSize: 12 },
} as const

/** Values are numbers only to set the size of each mark. Text always uses the exact strings. */
const compact = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value)

function TooltipBox({ children }: { children: ReactNode }) {
  return (
    <div className="figures rounded-lg border border-control bg-surface px-3 py-2 text-sm shadow-pop">
      {children}
    </div>
  )
}

export function CashFlowChart({ months }: { months: Dashboard['cash_flow'] }) {
  const data = months.map((flow) => ({
    ...flow,
    in: Math.max(Number(flow.income), 0),
    out: Math.max(Number(flow.spending), 0),
  }))
  return (
    <figure>
      <div className="h-48" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
            accessibilityLayer={false}
          >
            <XAxis
              dataKey="month"
              tickFormatter={formatShortMonth}
              padding={{ left: 14, right: 14 }}
              {...axis}
            />
            <YAxis width={48} tickCount={4} tickFormatter={compact} {...axis} />
            <Tooltip
              cursor={{ stroke: 'var(--color-control)' }}
              isAnimationActive={false}
              content={({ payload }: TooltipContentProps) => {
                const flow = payload?.[0]?.payload as (typeof data)[number] | undefined
                if (!flow) return null
                return (
                  <TooltipBox>
                    <p className="font-medium">{formatMonth(flow.month)}</p>
                    <p>{formatMoney(flow.income)} in</p>
                    <p>{formatMoney(flow.spending)} out</p>
                  </TooltipBox>
                )
              }}
            />
            <Line
              dataKey="in"
              stroke="var(--color-positive)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
            <Line
              dataKey="out"
              stroke="var(--color-field)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 flex gap-4 text-sm text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-positive" aria-hidden /> Money in
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-field" aria-hidden /> Money out
        </span>
      </figcaption>
      <details className="mt-2 text-sm">
        <summary className="w-fit cursor-pointer rounded py-1 font-medium text-accent">
          Show exact amounts
        </summary>
        <table className="mt-1 w-full text-right">
          <caption className="sr-only">Cash flow by month</caption>
          <thead className="text-muted">
            <tr className="[&>th]:py-1 [&>th]:font-medium [&>th:first-child]:text-left">
              <th scope="col">Month</th>
              <th scope="col">In</th>
              <th scope="col">Out</th>
              <th scope="col">Net</th>
            </tr>
          </thead>
          <tbody>
            {months.map(({ month, income, spending, net }) => (
              <tr key={month} className="border-t border-line [&>td]:py-1.5">
                <th scope="row" className="text-left font-normal">
                  {formatMonth(month)}
                </th>
                <td>{formatMoney(income)}</td>
                <td>{formatMoney(spending)}</td>
                <td>{formatMoney(net, { signed: true })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}

export function NetWorthChart({ points }: { points: Dashboard['net_worth_history'] }) {
  const data = points.map((point) => ({ ...point, value: Number(point.amount) }))
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last || points.length < 2) {
    return (
      <p className="text-sm text-muted">The chart starts once there are two days of history.</p>
    )
  }
  return (
    <figure>
      <div className="h-48" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
            accessibilityLayer={false}
          >
            <XAxis dataKey="date" tickFormatter={formatDay} minTickGap={48} {...axis} />
            <YAxis
              width={48}
              tickCount={4}
              tickFormatter={compact}
              domain={['auto', 'auto']}
              {...axis}
            />
            <Tooltip
              isAnimationActive={false}
              cursor={{ stroke: 'var(--color-control)' }}
              content={({ payload }: TooltipContentProps) => {
                const point = payload?.[0]?.payload as (typeof data)[number] | undefined
                if (!point) return null
                return (
                  <TooltipBox>
                    <p className="font-medium">{formatMoney(point.amount)}</p>
                    <p className="text-muted">{formatFullDay(point.date)}</p>
                  </TooltipBox>
                )
              }}
            />
            <Area
              dataKey="value"
              baseValue="dataMin"
              stroke="var(--color-accent)"
              strokeWidth={2}
              fill="var(--color-accent)"
              fillOpacity={0.08}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 text-sm text-muted">
        {formatMoney(first.amount)} on {formatFullDay(first.date)}, {formatMoney(last.amount)} on{' '}
        {formatFullDay(last.date)}
      </figcaption>
    </figure>
  )
}
