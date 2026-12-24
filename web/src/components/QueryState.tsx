import type { ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import type { Icon as PhosphorIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'

type QueryLike<T> = Pick<UseQueryResult<T>, 'data' | 'error' | 'refetch' | 'isFetching'> & {
  isPlaceholderData?: boolean
}

interface QueryStateProps<T> {
  query: QueryLike<T>
  children: (data: T) => ReactNode
}

/**
 * Shows a page's loading and error states. Old data stays visible when a refresh fails, and
 * dims while a different month or filter loads in its place.
 */
export function QueryState<T>({ query, children }: QueryStateProps<T>) {
  const { data, error, refetch, isFetching, isPlaceholderData = false } = query
  const retry = (
    <Button variant="outline" size="sm" pending={isFetching} onClick={() => void refetch()}>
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
      <div
        aria-busy={isPlaceholderData}
        // Opening something from the old month would lose it when the new one arrives.
        inert={isPlaceholderData}
        className={cn(
          'transition-opacity duration-150',
          isPlaceholderData && 'opacity-60 delay-150',
        )}
      >
        {children(data)}
      </div>
    </>
  )
}

/** Most pages load too fast to need this, so it waits a moment before showing. */
function Loading() {
  return (
    <p role="status" className="min-h-60 animate-fade-in py-8 text-muted [animation-delay:300ms]">
      Loading
    </p>
  )
}

interface EmptyProps {
  title: string
  icon?: PhosphorIcon
  children?: ReactNode
}

export function Empty({ title, icon: Icon, children }: EmptyProps) {
  return (
    <div className="flex flex-col items-center border-y border-line px-6 py-14 text-center">
      {Icon && <Icon weight="duotone" className="mb-4 size-9 text-accent" aria-hidden />}
      <h2 className="font-display text-xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-1.5 max-w-prose space-y-4 text-sm text-muted">{children}</div>
    </div>
  )
}
