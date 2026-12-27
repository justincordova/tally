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
import {
  daysBetween,
  formatDay,
  formatFullDay,
  formatMonth,
  formatMonthName,
  formatShortMonth,
  monthOf,
} from '@/lib/dates'
import { formatMoney, fromCents, isNegative, isZero, toCents } from '@/lib/money'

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

interface CashFlowChartProps {
  months: Dashboard['cash_flow']
  today: string
}

/** The month still in progress is dashed, so its lower totals don't look like a drop. */
export function CashFlowChart({ months, today }: CashFlowChartProps) {
  const current = months.findIndex(({ month }) => month === monthOf(today))
  const complete = current === -1 ? months.length : current
  const data = months.map((flow, index) => {
    const moneyIn = Math.max(Number(flow.income), 0)
    const moneyOut = Math.max(Number(flow.spending), 0)
    const joinsCurrent = index >= complete - 1 && current !== -1
    return {
      ...flow,
      in: index < complete ? moneyIn : null,
      out: index < complete ? moneyOut : null,
      inSoFar: joinsCurrent ? moneyIn : null,
      outSoFar: joinsCurrent ? moneyOut : null,
    }
  })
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
                    <p className="font-medium">
                      {formatMonth(flow.month)}
                      {flow.month === monthOf(today) && ' so far'}
                    </p>
                    <p>{formatMoney(flow.income)} in</p>
                    <p>{formatMoney(flow.spending)} out</p>
                  </TooltipBox>
                )
              }}
            />
            {(['in', 'out', 'inSoFar', 'outSoFar'] as const).map((key) => (
              <Line
                key={key}
                dataKey={key}
                stroke={key.startsWith('in') ? 'var(--color-positive)' : 'var(--color-field)'}
                strokeWidth={2}
                strokeDasharray={key.endsWith('SoFar') ? '3 4' : undefined}
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 text-sm text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-positive" aria-hidden /> Money in
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-field" aria-hidden /> Money out
        </span>
        {current !== -1 && <span>Dashed: {formatMonthName(monthOf(today))} so far</span>}
      </figcaption>
      <table className="sr-only">
        <caption>Cash flow by month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">In</th>
            <th scope="col">Out</th>
            <th scope="col">Net</th>
          </tr>
        </thead>
        <tbody>
          {months.map(({ month, income, spending, net }) => (
            <tr key={month}>
              <th scope="row">{formatMonth(month)}</th>
              <td>{formatMoney(income)}</td>
              <td>{formatMoney(spending)}</td>
              <td>{formatMoney(net, { signed: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

/** Fewer days than this say more about when payments land than about where things are heading. */
const MIN_HISTORY_DAYS = 7

/** Keeps a balance that barely moves from looking like a cliff. */
function netWorthDomain(values: number[]): [number, number] | ['auto', 'auto'] {
  const low = Math.min(...values)
  const high = Math.max(...values)
  const room = Math.max(Math.abs(high) * 0.02, 5)
  return high - low < room ? [Math.floor(low - room), Math.ceil(high + room)] : ['auto', 'auto']
}

interface NetWorthChartProps {
  points: Dashboard['net_worth_history']
  /** The part of the change that came with accounts added along the way. */
  added: string
}

export function NetWorthChart({ points, added }: NetWorthChartProps) {
  const data = points.map((point) => ({ ...point, value: Number(point.amount) }))
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last || daysBetween(first.date, last.date) < MIN_HISTORY_DAYS) {
    return <p className="text-sm text-muted">A chart appears here after a week of history.</p>
  }
  const change = fromCents(toCents(last.amount) - toCents(first.amount))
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
              domain={netWorthDomain(data.map(({ value }) => value))}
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
        {isZero(change)
          ? 'No change'
          : `${isNegative(change) ? 'Down' : 'Up'} ${formatMoney(change, { absolute: true })}`}{' '}
        since {formatFullDay(first.date)}
        {!isZero(added) &&
          `. Accounts you added since then make up ${formatMoney(added, { signed: true })} of that.`}
      </figcaption>
    </figure>
  )
}
