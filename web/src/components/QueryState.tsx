import type { ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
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
    <div role="status" className="space-y-4 py-2">
      <span className="sr-only">Loading</span>
      {['w-2/5', 'w-full', 'w-4/5', 'w-3/5'].map((width) => (
        <div key={width} className={`h-5 rounded bg-line/60 ${width}`} />
      ))}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="max-w-prose space-y-3 py-10">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="space-y-4 text-muted">{children}</div>
    </div>
  )
}
