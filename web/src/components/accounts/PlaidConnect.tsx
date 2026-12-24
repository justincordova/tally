import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from 'react-plaid-link'
import { ApiError, request } from '@/api/client'
import { useIsSyncing, useSync } from '@/api/queries'
import type { PlaidItem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { showNotice } from '@/lib/notice'

interface PlaidConnectProps {
  /** Repairs this bank's login. Without it, a new bank is linked. */
  item?: PlaidItem
  /** The login still works, so only choose which of its accounts to share. */
  choosing?: boolean
}

interface NewBank {
  publicToken: string
  metadata: PlaidLinkOnSuccessMetadata
  /** The person knows it looks like a bank that is already connected. */
  confirmed?: boolean
}

interface Duplicate {
  message: string
  bank: NewBank
}

const nameOf = ({ institution }: PlaidLinkOnSuccessMetadata) => institution?.name ?? 'Your bank'

export default function PlaidConnect({ item, choosing = false }: PlaidConnectProps) {
  const client = useQueryClient()
  const sync = useSync()
  const syncing = useIsSyncing()
  const [token, setToken] = useState<string | null>(null)
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null)

  const start = useMutation({
    mutationFn: () =>
      request<{ link_token: string }>('POST', '/plaid/link-token', {
        body: { item_id: item?.id, select_accounts: choosing },
      }),
    onSuccess: ({ link_token }) => setToken(link_token),
  })

  const connect = useMutation({
    meta: { showsOwnError: true },
    mutationFn: ({ publicToken, metadata, confirmed }: NewBank) =>
      request<PlaidItem>('POST', '/plaid/items', {
        body: {
          public_token: publicToken,
          institution_id: metadata.institution?.institution_id,
          institution_name: nameOf(metadata),
          accounts: metadata.accounts.map(({ name, mask }) => ({ name, mask })),
          confirm_duplicate: confirmed ?? false,
        },
      }),
    onSuccess: (_saved, { metadata }) =>
      finish(`${nameOf(metadata)} is connected. Its history can take a few minutes to arrive.`),
    onError: (error, bank) => {
      if (error instanceof ApiError && error.code === 'likely_duplicate') {
        setDuplicate({ message: error.message, bank })
      } else {
        showNotice({ message: error.message, tone: 'error' })
      }
    },
  })

  const repair = useMutation({
    mutationFn: (id: number) => request('POST', `/plaid/items/${id}/repaired`),
    onSuccess: () =>
      finish(choosing ? 'Your account choices are saved.' : 'The bank is connected again.'),
  })

  async function finish(message: string) {
    showNotice({ message, tone: 'info' })
    await client.invalidateQueries({ queryKey: ['plaid-items'] })
    sync.mutate(message)
  }

  // Off until the bank is saved, so it can't be linked twice.
  const busy = start.isPending || token !== null || connect.isPending || repair.isPending || syncing

  return (
    <>
      <Button
        size={item ? 'sm' : 'md'}
        variant={choosing ? 'ghost' : item ? 'outline' : 'primary'}
        aria-label={choosing ? `Choose accounts from ${item?.institution_name}` : undefined}
        pending={busy}
        onClick={() => start.mutate()}
      >
        {choosing ? 'Choose accounts' : item ? 'Log in again' : 'Connect a bank'}
      </Button>
      {token && (
        <LinkWindow
          token={token}
          onSuccess={(publicToken, metadata) => {
            setToken(null)
            if (item) repair.mutate(item.id)
            else if (publicToken) connect.mutate({ publicToken, metadata })
          }}
          onExit={(message) => {
            setToken(null)
            if (message) showNotice({ message, tone: 'error' })
          }}
        />
      )}
      {duplicate && (
        <Dialog
          open
          onClose={() => setDuplicate(null)}
          title="This bank may already be connected"
          description={duplicate.message}
        >
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDuplicate(null)}>Don't connect it again</Button>
            <Button
              variant="outline"
              onClick={() => {
                setDuplicate(null)
                connect.mutate({ ...duplicate.bank, confirmed: true })
              }}
            >
              Connect anyway
            </Button>
          </div>
        </Dialog>
      )}
    </>
  )
}

interface LinkWindowProps {
  token: string
  onSuccess: (publicToken: string | null, metadata: PlaidLinkOnSuccessMetadata) => void
  onExit: (message: string | null) => void
}

/** Opens Plaid's own window as soon as its script is ready. */
function LinkWindow({ token, onSuccess, onExit }: LinkWindowProps) {
  const { open, ready, error } = usePlaidLink({
    token,
    onSuccess,
    onExit: (problem) => onExit(problem?.display_message ?? problem?.error_message ?? null),
  })
  const failed = error !== null

  useEffect(() => {
    if (ready) open()
  }, [ready, open])

  useEffect(() => {
    if (failed)
      onExit(
        "Plaid's window couldn't load. Check your connection or ad blocker, then reload the page.",
      )
    // onExit changes on every render, but only a new failure should be reported.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed])

  return null
}
