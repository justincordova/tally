import { Switch as Radix } from 'radix-ui'
import type { ComponentProps } from 'react'

export function Switch(props: ComponentProps<typeof Radix.Root>) {
  return (
    <Radix.Root
      className="relative h-6 w-10 shrink-0 rounded-full bg-field transition-colors duration-200 after:absolute after:-inset-2.5 disabled:opacity-60 data-[state=checked]:bg-accent"
      {...props}
    >
      <Radix.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-(--ease-out) data-[state=checked]:translate-x-[1.125rem] data-[state=checked]:bg-on-accent" />
    </Radix.Root>
  )
}
