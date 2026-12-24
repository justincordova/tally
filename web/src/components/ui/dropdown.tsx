import { CaretDown } from '@phosphor-icons/react'

/** The look shared by every button that opens a list. Pair it with `DropdownCaret`. */

export const dropdownTrigger =
  'group/dropdown flex h-9.5 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-3 text-left text-sm transition-[background-color,border-color,box-shadow] duration-150 outline-none focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/20 disabled:cursor-default disabled:opacity-60 pointer-coarse:h-11'

export const dropdownBorder =
  'border border-field bg-surface enabled:hover:bg-raised active:bg-raised data-[state=open]:border-accent data-[state=open]:ring-3 data-[state=open]:ring-accent/20'

/** The list slides out of the button, from whichever side it opens on. */

export const dropdownPanel =
  'z-60 rounded-xl border border-control bg-surface text-ink shadow-pop outline-none data-[side=top]:[--drop:8px] data-[state=closed]:animate-drop-out data-[state=open]:animate-drop-in'

export const dropdownOption =
  'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none select-none pointer-coarse:min-h-11'

export function DropdownCaret() {
  return (
    <CaretDown
      className="size-4 shrink-0 text-muted transition-transform duration-200 ease-(--ease-out) group-data-[state=open]/dropdown:rotate-180"
      aria-hidden
    />
  )
}
