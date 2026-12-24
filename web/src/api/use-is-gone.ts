import { useCallback, useEffect, useRef } from 'react'

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      isLogin?: boolean
      /** The form shows the error itself, unless `isGone` says it has closed. */
      showsOwnError?: boolean
      isGone?: () => boolean
    }
  }
}

/** Lets something that outlives the component, such as a save, check whether it has closed. */
export function useIsGone(): () => boolean {
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => void (gone.current = true)
  }, [])
  return useCallback(() => gone.current, [])
}
