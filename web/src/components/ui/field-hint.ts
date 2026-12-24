import { createContext, useContext } from 'react'

/** The id of the hint for the control inside a `Field`. */
export const HintId = createContext<string | undefined>(undefined)

/** Joins the ids of everything that describes a control, including the hint of its field. */
export function useDescription(own?: string): string | undefined {
  return [own, useContext(HintId)].filter(Boolean).join(' ') || undefined
}
