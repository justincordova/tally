import { useQuery } from '@tanstack/react-query'
import { rulesQuery, useUndoRule } from '@/api/queries'
import type { SavedRule } from '@/api/types'
import { showNotice } from '@/lib/notice'

/** Says what saving a rule did to past transactions, and offers to take it back. */
export function useRuleNotice() {
  const { data: before } = useQuery(rulesQuery)
  const undo = useUndoRule()

  return (message: string, saved: SavedRule) => {
    const { changed } = saved
    const count = changed === 1 ? '1 past transaction' : `${changed} past transactions`
    showNotice({
      message: changed > 0 ? `${message} ${count} updated.` : message,
      tone: 'info',
      action: before && { label: 'Undo', run: () => undo.mutate({ saved, before }) },
    })
  }
}
