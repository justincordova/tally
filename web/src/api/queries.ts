import {
  infiniteQueryOptions,
  queryOptions,
  useIsMutating,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type MutationKey,
  type QueryClient,
} from '@tanstack/react-query'
import { request } from '@/api/client'
import type {
  Account,
  AccountEdit,
  AccountType,
  BudgetEdit,
  BudgetMonth,
  Category,
  CategoryBudget,
  CategoryKind,
  Dashboard,
  ImportResult,
  PlaidItems,
  ReviewResult,
  Rule,
  RulePattern,
  SavedRule,
  NewTransaction,
  Series,
  SeriesCreate,
  SpendingReport,
  SplitInput,
  StartingBudgets,
  SyncRun,
  Transaction,
  TransactionEdit,
  TransactionPage,
  TransactionSummary,
  TransferPair,
} from '@/api/types'
import { currentVisit } from '@/api/session'
import { useIsGone } from '@/api/use-is-gone'
import { showNotice } from '@/lib/notice'

export interface TransactionFilters {
  search?: string
  account_id?: number
  category_id?: number
  recurring_series_id?: number
  uncategorized?: boolean
  date_from?: string
  date_to?: string
  reviewed?: boolean
  excluded?: boolean
  pending?: boolean
  amount_min?: string
  amount_max?: string
  either_direction?: boolean
}

export const dashboardQuery = (month?: string) =>
  queryOptions({
    queryKey: ['dashboard', month ?? 'current'],
    queryFn: () => request<Dashboard>('GET', '/dashboard', { query: { month } }),
  })

export const budgetsQuery = (month: string) =>
  queryOptions({
    queryKey: ['budgets', month],
    queryFn: () => request<BudgetMonth>('GET', '/budgets', { query: { month } }),
  })

export const recurringQuery = queryOptions({
  queryKey: ['recurring'],
  queryFn: () => request<Series[]>('GET', '/recurring'),
})

export const accountsQuery = queryOptions({
  queryKey: ['accounts'],
  queryFn: () => request<Account[]>('GET', '/accounts'),
})

export const categoriesQuery = queryOptions({
  queryKey: ['categories'],
  queryFn: () => request<Category[]>('GET', '/categories'),
})

export const rulesQuery = queryOptions({
  queryKey: ['rules'],
  queryFn: () => request<Rule[]>('GET', '/rules'),
})

export const plaidItemsQuery = queryOptions({
  queryKey: ['plaid-items'],
  queryFn: () => request<PlaidItems>('GET', '/plaid/items'),
  refetchInterval: 5 * 60_000,
})

export const syncRunsQuery = queryOptions({
  queryKey: ['sync-runs'],
  queryFn: () => request<SyncRun[]>('GET', '/sync/runs'),
})

export const lastBackupQuery = queryOptions({
  queryKey: ['sync-runs', 'backup'],
  queryFn: async () => {
    const [latest] = await request<SyncRun[]>('GET', '/sync/runs', { query: { kind: 'backup' } })
    return latest ?? null
  },
})

export const reviewCountQuery = queryOptions({
  queryKey: ['review-count'],
  queryFn: () => request<{ count: number }>('GET', '/transactions/review-count'),
})

export const transactionsQuery = (filters: TransactionFilters, limit = 100) =>
  infiniteQueryOptions({
    queryKey: ['transactions', filters, limit],
    queryFn: ({ pageParam }) =>
      request<TransactionPage>('GET', '/transactions', {
        query: { ...filters, cursor: pageParam, limit },
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  })

export const transactionQuery = (id: number) =>
  queryOptions({
    queryKey: ['transaction', id],
    queryFn: () => request<Transaction>('GET', `/transactions/${id}`),
  })

export const transactionSummaryQuery = (filters: TransactionFilters) =>
  queryOptions({
    queryKey: ['transaction-summary', filters],
    queryFn: () =>
      request<TransactionSummary>('GET', '/transactions/summary', { query: { ...filters } }),
  })

export const spendingReportQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ['spending-report', from, to],
    queryFn: () => request<SpendingReport>('GET', '/reports/spending', { query: { from, to } }),
  })

const TOTALS = [
  'dashboard',
  'budgets',
  'review-count',
  'recurring',
  'transaction-summary',
  'transfer-pairs',
  'spending-report',
]

/** Everything calculated from transactions. Lists are left alone so rows don't jump mid-edit. */
function refreshTotals(client: QueryClient) {
  for (const key of TOTALS) void client.invalidateQueries({ queryKey: [key] })
}

function editLists(client: QueryClient, edit: (item: Transaction) => Transaction) {
  client.setQueriesData<InfiniteData<TransactionPage>>({ queryKey: ['transactions'] }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map(edit),
          })),
        }
      : data,
  )
}

/** Marks rows in the lists already loaded, so an old answer can't bring them back. */
export function markInLists(client: QueryClient, ids: number[], reviewed: boolean) {
  editLists(client, (item) => (ids.includes(item.id) ? { ...item, reviewed } : item))
}

async function replaceTransaction(client: QueryClient, changed: Transaction) {
  // A list requested before this edit was saved would put the old row back.
  const reloading = new Set(
    client
      .getQueryCache()
      .findAll({ queryKey: ['transactions'], fetchStatus: 'fetching' })
      .map(({ queryHash }) => queryHash),
  )
  await client.cancelQueries({ queryKey: ['transactions'] })
  await client.cancelQueries({ queryKey: transactionQuery(changed.id).queryKey })
  editLists(client, (item) => (item.id === changed.id ? changed : item))
  // For details opened from a link, or still open after the row leaves a filtered list.
  client.setQueryData(transactionQuery(changed.id).queryKey, changed)
  refreshTotals(client)
  // Mark other cached lists as old, so they reload the next time they are opened.
  void client.invalidateQueries({ queryKey: ['transactions'], refetchType: 'none' })
  void client.refetchQueries({
    queryKey: ['transactions'],
    type: 'active',
    predicate: (query) => query.state.data === undefined || reloading.has(query.queryHash),
  })
}

export function useUpdateTransaction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...edit }: TransactionEdit & { id: number }) =>
      request<Transaction>('PATCH', `/transactions/${id}`, { body: edit }),
    onSuccess: (changed) => replaceTransaction(client, changed),
  })
}

export function useSaveSplits({ showsOwnError = true } = {}) {
  const client = useQueryClient()
  const isGone = useIsGone()
  return useMutation({
    meta: { showsOwnError, isGone },
    mutationFn: ({ id, splits }: { id: number; splits: SplitInput[] }) =>
      request<Transaction>('PUT', `/transactions/${id}/splits`, { body: { splits } }),
    onSuccess: (changed) => replaceTransaction(client, changed),
  })
}

/** The caller reloads the transaction lists, because the inbox needs to know when that is done. */
export function useReviewTransactions() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (ids: number[]) =>
      request<ReviewResult>('POST', '/transactions/review', { body: { ids } }),
    onSuccess: () => refreshTotals(client),
  })
}

/** Clears everything dated earlier than a day, including rows that aren't loaded. */
export const useReviewBefore = () =>
  useChange((before: string) =>
    request<ReviewResult>('POST', '/transactions/review', { body: { before } }),
  )

export function useUndoReview() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (ids: number[]) =>
      request<ReviewResult>('POST', '/transactions/review', { body: { ids, reviewed: false } }),
    onSettled: () => {
      refreshTotals(client)
      void client.invalidateQueries({ queryKey: ['transactions'] })
    },
  })
}

/** For changes that can touch any number on screen, such as rules, imports, and syncs. */
function useChange<Input, Output>(
  mutationFn: (input: Input) => Promise<Output>,
  {
    showsOwnError = false,
    mutationKey,
  }: { showsOwnError?: boolean; mutationKey?: MutationKey } = {},
) {
  const client = useQueryClient()
  const isGone = useIsGone()
  return useMutation({
    mutationKey,
    mutationFn,
    meta: { showsOwnError, isGone },
    onSuccess: () =>
      client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'session' }),
  })
}

export const useSetBudget = (options?: { showsOwnError: boolean }) =>
  useChange(
    ({ category_id, ...body }: BudgetEdit & { category_id: number }) =>
      request<BudgetMonth>('PUT', `/budgets/${category_id}`, { body }),
    options,
  )

/** Sets the first budgets of a month together, or none of them if one is refused. */
export const useStartBudgets = () =>
  useChange((body: StartingBudgets) => request<BudgetMonth>('POST', '/budgets', { body }), {
    showsOwnError: true,
  })

/** Puts a category's budget for a month back as it was in `before`, even for one month only. */
export async function restoreBudget(month: string, before: CategoryBudget) {
  const path = `/budgets/${before.category_id}`
  const { budget, next_budget, set_this_month } = before
  if (!set_this_month) {
    await request('DELETE', path, { query: { month } })
    return
  }
  // The amount was for this month only, so the lasting one goes back first.
  const once = next_budget !== budget
  if (once) await request('PUT', path, { body: { month, amount: next_budget } })
  await request('PUT', path, {
    body: { month, amount: budget, ...(once && { only_this_month: true }) },
  })
}

export const useRestoreBudget = () =>
  useChange(({ month, before }: { month: string; before: CategoryBudget }) =>
    restoreBudget(month, before),
  )

export const useDismissSeries = () =>
  useChange(({ id, dismissed }: { id: number; dismissed: boolean }) =>
    request<Series>('PATCH', `/recurring/${id}`, { body: { dismissed } }),
  )

/** Corrects a bill from its latest charge on. */
export const useEditSeries = () =>
  useChange(
    ({ id, ...body }: Omit<SeriesCreate, 'transaction_id'> & { id: number }) =>
      request<Series>('PUT', `/recurring/${id}`, { body }),
    { showsOwnError: true },
  )

/** Makes a charge repeat as the user says. Answers with the transaction, now linked to it. */
export const useSetRepeating = () =>
  useChange(
    async (body: SeriesCreate) => {
      await request<Series>('POST', '/recurring', { body })
      return request<Transaction>('GET', `/transactions/${body.transaction_id}`)
    },
    { showsOwnError: true },
  )

/** Forgets a bill the user set, or stops counting one that Tally found. */
export const useStopRepeating = () =>
  useChange(
    async ({ series, transactionId }: { series: Series; transactionId: number }) => {
      const path = `/recurring/${series.id}`
      if (series.manual) await request<void>('DELETE', path)
      else await request<Series>('PATCH', path, { body: { dismissed: true } })
      return request<Transaction>('GET', `/transactions/${transactionId}`)
    },
    { showsOwnError: true },
  )

export const useDeleteTransaction = () =>
  useChange((id: number) => request<void>('DELETE', `/transactions/${id}`))

export const useAddTransaction = () =>
  useChange((body: NewTransaction) => request<Transaction>('POST', '/transactions', { body }), {
    showsOwnError: true,
  })

export const transferPairsQuery = queryOptions({
  queryKey: ['transfer-pairs'],
  queryFn: () => request<TransferPair[]>('GET', '/transactions/transfer-pairs'),
})

const editTransaction = (id: number, body: TransactionEdit) =>
  request<Transaction>('PATCH', `/transactions/${id}`, { body })

/** Puts back the category and review state a transaction had. */
const restoreTransaction = ({
  id,
  category,
  category_source,
  reviewed,
  auto_reviewed,
}: Transaction) =>
  editTransaction(id, {
    category_id: category_source === 'manual' && category ? category.id : null,
    reviewed,
    auto_reviewed,
  })

interface TransferDecision {
  pairs: TransferPair[]
  areTransfers: boolean
}

/** Settles whether pairs are transfers. Either way both halves are reviewed, and can be put back. */
export function useDecideTransfers() {
  const undo = useChange(async (pairs: TransferPair[]) => {
    for (const { money_out, money_in } of pairs) {
      await restoreTransaction(money_out)
      await restoreTransaction(money_in)
    }
  })
  return useChange(async ({ pairs, areTransfers }: TransferDecision) => {
    for (const { money_out, money_in, category } of pairs) {
      const edit = { ...(areTransfers && { category_id: category.id }), reviewed: true }
      await editTransaction(money_out.id, edit)
      try {
        await editTransaction(money_in.id, edit)
      } catch (error) {
        // One half alone would look like spending or income that never happened.
        await restoreTransaction(money_out)
        throw error
      }
    }
    const many = pairs.length > 1
    showNotice({
      message: !areTransfers
        ? 'Not a transfer. Both are marked as reviewed.'
        : many
          ? `Marked ${pairs.length} transfers between your accounts.`
          : 'Marked as a transfer between your accounts.',
      tone: 'info',
      action: { label: 'Undo', run: () => undo.mutate(pairs) },
    })
  })
}

interface NewAccount {
  name: string
  type: AccountType
  current_balance: string
  currency: string
}

export const useCreateAccount = () =>
  useChange((body: NewAccount) => request<Account>('POST', '/accounts', { body }), {
    showsOwnError: true,
  })

export const useUpdateAccount = () =>
  useChange(
    ({ id, ...body }: AccountEdit & { id: number }) =>
      request<Account>('PATCH', `/accounts/${id}`, { body }),
    { showsOwnError: true },
  )

interface CategoryFields {
  name: string
  group: string
  icon: string
  kind: CategoryKind
}

export const useSaveCategory = () =>
  useChange(
    ({ id, ...body }: CategoryFields & { id?: number }) =>
      id === undefined
        ? request<Category>('POST', '/categories', { body })
        : request<Category>('PATCH', `/categories/${id}`, { body }),
    { showsOwnError: true },
  )

export const useSetRollover = () =>
  useChange(
    ({ id, rollover }: { id: number; rollover: boolean }) =>
      request<Category>('PATCH', `/categories/${id}`, { body: { rollover } }),
    { showsOwnError: true },
  )

export const useDeleteCategory = () =>
  useChange(
    ({ id, replacement_id }: { id: number; replacement_id: number | null }) =>
      request<void>('DELETE', `/categories/${id}`, { query: { replacement_id } }),
    { showsOwnError: true },
  )

export const useSaveRule = () =>
  useChange(
    ({ id, ...body }: RulePattern & { category_id: number; first?: boolean; id?: number }) =>
      id === undefined
        ? request<SavedRule>('POST', '/rules', { body })
        : request<SavedRule>('PATCH', `/rules/${id}`, { body }),
    { showsOwnError: true },
  )

/** Puts one saved rule back as it was. `before` is the full list from before the change. */
export const useUndoRule = () =>
  useChange(async ({ saved, before }: { saved: SavedRule; before: Rule[] }) => {
    const { id } = saved
    const old = before.find((rule) => rule.id === id)
    if (!old) return request('DELETE', `/rules/${id}`)
    const { field, match, value, category_id } = old
    await request('PATCH', `/rules/${id}`, { body: { field, match, value, category_id } })
    if (saved.position === old.position) return
    // Other rules may have changed since, so only this one moves back.
    const ids = (await request<Rule[]>('GET', '/rules')).map((rule) => rule.id)
    const others = ids.filter((other) => other !== id)
    const next = before.slice(before.indexOf(old) + 1).find((rule) => others.includes(rule.id))
    others.splice(next ? others.indexOf(next.id) : others.length, 0, id)
    await request('PUT', '/rules/order', { body: { ids: others } })
  })

export const useDeleteRule = () =>
  useChange((id: number) => request<void>('DELETE', `/rules/${id}`), { showsOwnError: true })

export const useOrderRules = () =>
  useChange((ids: number[]) => request<Rule[]>('PUT', '/rules/order', { body: { ids } }))

const SYNC_KEY = ['sync']

/** Whether a sync is running, wherever in the app it was started. */
export const useIsSyncing = () => useIsMutating({ mutationKey: SYNC_KEY }) > 0

/** Pass a message to show it instead of the usual one when the sync works. */
export const useSync = () =>
  useChange(
    async (doneMessage: string | void) => {
      const visit = currentVisit()
      const runs = await request<SyncRun[]>('POST', '/sync')
      // Somebody else may have logged in while it ran.
      if (visit !== currentVisit()) return runs
      const failed = runs.find(({ status }) => status === 'failed')
      const added = runs.reduce((sum, run) => sum + run.added, 0)
      showNotice(
        failed
          ? { message: failed.error ?? "A bank couldn't sync.", tone: 'error' }
          : {
              message:
                doneMessage ??
                `Up to date. ${added} new ${added === 1 ? 'transaction' : 'transactions'}.`,
              tone: 'info',
            },
      )
      return runs
    },
    { mutationKey: SYNC_KEY },
  )

export const useRemoveBank = () =>
  useChange(
    ({ id, ...query }: { id: number; keep_history: boolean; only_here: boolean }) =>
      request<void>('DELETE', `/plaid/items/${id}`, { query }),
    { showsOwnError: true },
  )

export const useImport = () =>
  useChange((body: FormData) => request<ImportResult>('POST', '/imports', { body }), {
    showsOwnError: true,
  })

export const useUndoImport = () =>
  useChange(async (runId: number) => {
    const { deleted } = await request<{ deleted: number }>('DELETE', `/imports/${runId}`)
    showNotice({
      message: `Import undone. ${deleted === 1 ? '1 transaction' : `${deleted} transactions`} removed.`,
      tone: 'info',
    })
  })
