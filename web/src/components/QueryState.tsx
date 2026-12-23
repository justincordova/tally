import type { ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import type { Icon as PhosphorIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'

type QueryLike<T> = Pick<UseQueryResult<T>, 'data' | 'error' | 'refetch' | 'isFetching'>

interface QueryStateProps<T> {
  query: QueryLike<T>
  children: (data: T) => ReactNode
}

/** Shows a page's loading and error states. Old data stays visible when a refresh fails. */
export function QueryState<T>({ query, children }: QueryStateProps<T>) {
  const { data, error, refetch, isFetching } = query
  const retry = (
    <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>
      Try again
    </Button>
  )
  if (data === undefined) {
    if (!error) return <Loading />
    return (
      <div role="alert" className="flex flex-col items-start gap-3 py-8">
        <p>{error.message}</p>
        {retry}
      </div>
    )
  }
  return (
    <>
      {error && (
        <div role="alert" className="mb-6 flex flex-wrap items-center gap-3 text-sm text-warning">
          <p>These numbers may be out of date. {error.message}</p>
          {retry}
        </div>
      )}
      {children(data)}
    </>
  )
}

function Loading() {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">Loading</span>
      <div className="h-48 animate-pulse rounded-xl bg-raised" />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="h-36 animate-pulse rounded-xl bg-raised" />
        <div className="h-36 animate-pulse rounded-xl bg-raised" />
      </div>
    </div>
  )
}

interface EmptyProps {
  title: string
  icon?: PhosphorIcon
  /** Shown instead of an icon. */
  mark?: ReactNode
  children?: ReactNode
}

export function Empty({ title, icon: Icon, mark, children }: EmptyProps) {
  return (
    <div className="flex flex-col items-center border-y border-line px-6 py-14 text-center">
      {mark}
      {Icon && <Icon weight="duotone" className="mb-4 size-9 text-accent" aria-hidden />}
      <h2 className="font-display text-xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-1.5 max-w-prose space-y-4 text-sm text-muted">{children}</div>
    </div>
  )
}
