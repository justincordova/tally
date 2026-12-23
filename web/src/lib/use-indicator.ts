import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

/** Places a marker under the child matching `selector`. It glides when `key` changes. */
export function useIndicator<T extends HTMLElement>(selector: string, key: unknown) {
  const ref = useRef<T>(null)
  const [box, setBox] = useState<{ x: number; width: number } | null>(null)
  const [settled, setSettled] = useState(false)

  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const measure = () => {
      const child = root.querySelector<HTMLElement>(selector)
      setBox(child ? { x: child.offsetLeft, width: child.offsetWidth } : null)
    }
    measure()
    // Fonts and wrapping change widths after the first paint.
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [selector, key])

  useLayoutEffect(() => {
    if (!box || settled) return
    const frame = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(frame)
  }, [box, settled])

  const style: CSSProperties = box
    ? {
        width: box.width,
        transform: `translateX(${box.x}px)`,
        transition: settled
          ? 'transform 240ms var(--ease-out), width 240ms var(--ease-out)'
          : 'none',
      }
    : { opacity: 0 }
  return { ref, style }
}
