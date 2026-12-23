import type { ReactNode } from 'react'

interface SettingRowProps {
  label: string
  hint?: string
  children: ReactNode
}

/** A setting's name on the left and its control on the right. */
export function SettingRow({ label, hint, children }: SettingRowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3">
      <div className="min-w-0 flex-1 basis-56 text-sm">
        <p className="font-medium">{label}</p>
        {hint && <p className="mt-0.5 text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  )
}
