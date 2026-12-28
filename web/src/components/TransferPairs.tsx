import { useQuery } from '@tanstack/react-query'
import { ArrowRight, X } from '@phosphor-icons/react'
import { transferPairsQuery, useDecideTransfers } from '@/api/queries'
import type { TransferPair } from '@/api/types'
import { Disclosure } from '@/components/Disclosure'
import { Button } from '@/components/ui/button'
import { formatDay } from '@/lib/dates'
import { formatMoney } from '@/lib/money'

const SHOWN = 3

/** Pairs of transactions that are probably one transfer, so neither counts as spending. */
export function TransferPairs() {
  const { data: pairs = [] } = useQuery(transferPairsQuery)
  const decide = useDecideTransfers()
  if (pairs.length === 0) return null
  const rest = pairs.slice(SHOWN)

  const row = (pair: TransferPair) => {
    const { money_out, money_in } = pair
    const amount = formatMoney(money_in.amount, {}, money_in.currency)
    const pending = decide.isPending && decide.variables.pairs.includes(pair)
    return (
      <li key={money_out.id} className="flex items-center gap-2 py-2.5 text-sm max-sm:flex-wrap">
        <div className="min-w-0 flex-1 max-sm:basis-full">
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
          pending={pending}
          aria-label={`Mark ${amount} as a transfer`}
          onClick={() => decide.mutate({ pairs: [pair], areTransfers: true })}
        >
          Mark as transfer
        </Button>
        <Button
          variant="ghost"
          size="icon"
          pending={pending}
          aria-label={`${amount} is not a transfer`}
          title="Not a transfer"
          onClick={() => decide.mutate({ pairs: [pair], areTransfers: false })}
        >
          <X className="size-4" />
        </Button>
      </li>
    )
  }

  return (
    <section className="card mb-6 px-4 pt-3 pb-1">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="text-sm font-semibold">
            {pairs.length === 1 ? 'This looks like a transfer' : 'These look like transfers'}
          </h2>
          <p className="text-sm text-muted">
            The same amount left one of your accounts and arrived in another.
          </p>
        </div>
        {pairs.length > 1 && (
          <Button
            size="sm"
            pending={decide.isPending && decide.variables.pairs.length > 1}
            onClick={() => decide.mutate({ pairs, areTransfers: true })}
          >
            Mark all {pairs.length}
          </Button>
        )}
      </div>
      <ul className="mt-1 divide-y divide-line">{pairs.slice(0, SHOWN).map(row)}</ul>
      {rest.length > 0 && (
        <Disclosure title={`${rest.length} more`} className="border-t border-line">
          <ul className="divide-y divide-line">{rest.map(row)}</ul>
        </Disclosure>
      )}
    </section>
  )
}
