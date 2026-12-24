import { type ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface TableProps {
  label: string
  headers: string[]
  /** The column with amounts lined up on the right. */
  amounts?: string
  children: ReactNode
}

export function Table({ label, headers, amounts, children }: TableProps) {
  return (
    <div className="figures card overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            {headers.map((header) => (
              <th
                key={header}
                scope="col"
                className={cn(
                  'px-3 py-2 font-medium whitespace-nowrap text-muted',
                  header === amounts && 'text-right',
                )}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}
