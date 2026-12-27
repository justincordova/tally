import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from '@phosphor-icons/react'
import { transferPairsQuery, useMatchTransfer } from '@/api/queries'
import { Button } from '@/components/ui/button'
import { formatDay } from '@/lib/dates'
import { formatMoney } from '@/lib/money'

/** Pairs of transactions that are probably one transfer, so neither counts as spending. */
export function TransferPairs() {
  const { data: pairs = [] } = useQuery(transferPairsQuery)
  const match = useMatchTransfer()
  if (pairs.length === 0) return null
  return (
    <section className="card mb-6 px-4 pt-3 pb-1">
      <h2 className="text-sm font-semibold">
        {pairs.length === 1 ? 'This looks like a transfer' : 'These look like transfers'}
      </h2>
      <p className="text-sm text-muted">
        The same amount left one of your accounts and arrived in another.
      </p>
      <ul className="mt-1 divide-y divide-line">
        {pairs.map((pair) => {
          const { money_out, money_in } = pair
          const amount = formatMoney(money_in.amount, {}, money_in.currency)
          return (
            <li key={money_out.id} className="flex items-center gap-4 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="figures font-medium">{amount}</p>
                <p className="flex flex-wrap items-center gap-x-1.5 text-muted">
                  {money_out.account_name}
                  <ArrowRight className="size-3.5" aria-label="to" />
                  {money_in.account_name}, {formatDay(money_out.effective_date)}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                pending={match.isPending && match.variables === pair}
                aria-label={`Mark ${amount} as a transfer`}
                onClick={() => match.mutate(pair)}
              >
                Mark as transfer
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
