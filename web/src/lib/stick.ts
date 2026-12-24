/** Cuts closer together than this would blur, so small purchases share a piece. */
const MIN_PIECE = 11

/** Splits the used part of a stick into pieces, each as long as what was spent. */
export function cutPieces(purchases: string[], used: number): number[] {
  const amounts = purchases.map(Number)
  const total = amounts.reduce((sum, amount) => sum + amount, 0)
  if (used <= 0) return []
  if (total <= 0) return [used]
  const widths: number[] = []
  let open = 0
  for (const amount of amounts) {
    open += (amount / total) * used
    if (open < MIN_PIECE) continue
    widths.push(open)
    open = 0
  }
  // Whatever is left at the end is too short to stand alone.
  const last = widths.pop() ?? 0
  return [...widths, last + open]
}
