import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from 'react-plaid-link'
import { ApiError, request } from '@/api/client'
import { useSync } from '@/api/queries'
import type { PlaidItem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { showNotice } from '@/lib/notice'

interface PlaidConnectProps {
  /** Repairs this bank's login. Without it, a new bank is linked. */
  item?: PlaidItem
}

interface Pending {
  message: string
  publicToken: string
  metadata: PlaidLinkOnSuccessMetadata
}

export default function PlaidConnect({ item }: PlaidConnectProps) {
  const client = useQueryClient()
  const sync = useSync()
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [duplicate, setDuplicate] = useState<Pending | null>(null)

  function fail(error: unknown) {
    const message = error instanceof Error ? error.message : 'The bank could not be connected.'
    showNotice({ message, tone: 'error' })
  }

  async function start() {
    setBusy(true)
    try {
      const body = { item_id: item?.id }
      const { link_token } = await request<{ link_token: string }>('POST', '/plaid/link-token', {
        body,
      })
      setToken(link_token)
    } catch (error) {
      setBusy(false)
      fail(error)
    }
  }

  async function connect(
    publicToken: string,
    metadata: PlaidLinkOnSuccessMetadata,
    confirmed = false,
  ) {
    const name = metadata.institution?.name ?? 'Your bank'
    try {
      await request<PlaidItem>('POST', '/plaid/items', {
        body: {
          public_token: publicToken,
          institution_id: metadata.institution?.institution_id,
          institution_name: name,
          accounts: metadata.accounts.map((account) => ({
            name: account.name,
            mask: account.mask,
          })),
          confirm_duplicate: confirmed,
        },
      })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'likely_duplicate') {
        setDuplicate({ message: error.message, publicToken, metadata })
      } else {
        fail(error)
      }
      return
    }
    await finish(`${name} is connected. Its history can take a few minutes to arrive.`)
  }

  async function repair(id: number) {
    try {
      await request('POST', `/plaid/items/${id}/repaired`)
      await finish('The bank is connected again.')
    } catch (error) {
      fail(error)
    }
  }

  async function finish(message: string) {
    showNotice({ message, tone: 'info' })
    await client.invalidateQueries({ queryKey: ['plaid-items'] })
    sync.mutate(message)
  }

  /** Keeps the button off until the bank is saved, so it can't be linked twice. */
  async function whileBusy(work: Promise<void>) {
    setToken(null)
    setBusy(true)
    await work
    setBusy(false)
  }

  return (
    <>
      <Button
        size={item ? 'sm' : 'md'}
        variant={item ? 'outline' : 'primary'}
        disabled={busy || sync.isPending}
        onClick={() => void start()}
      >
        {item ? 'Log in again' : 'Connect a bank'}
      </Button>
      {token && (
        <LinkWindow
          token={token}
          onSuccess={(publicToken, metadata) => {
            if (item) void whileBusy(repair(item.id))
            else if (publicToken) void whileBusy(connect(publicToken, metadata))
          }}
          onExit={(message) => {
            setToken(null)
            setBusy(false)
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
                void whileBusy(connect(duplicate.publicToken, duplicate.metadata, true))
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
