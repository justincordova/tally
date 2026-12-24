import { WarningCircle } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'

/** Shown in place of a page that crashed, so the menu around it keeps working. */
export function PageError({ error }: { error: unknown }) {
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-20 text-center">
      <WarningCircle weight="duotone" className="mb-4 size-9 text-over" aria-hidden />
      <h1 className="font-display text-xl font-semibold tracking-tight">
        Something went wrong here
      </h1>
      <p className="mt-1.5 max-w-prose text-sm text-muted">
        Your data is safe. Reloading usually fixes this, especially after an update.
      </p>
      <Button className="mt-5" onClick={() => window.location.reload()}>
        Reload Tally
      </Button>
      <details className="mt-6 max-w-prose text-sm text-muted">
        <summary className="cursor-pointer">Details</summary>
        <p className="mt-2 font-mono text-xs break-words">
          {error instanceof Error ? error.message : String(error)}
        </p>
      </details>
    </div>
  )
}
