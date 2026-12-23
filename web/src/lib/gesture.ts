/** Only the last stretch counts: a drag that paused before letting go isn't a flick. */
const WINDOW_MS = 80

/** Follows one coordinate of a pointer and says how fast it's moving, in px per ms. */
export function trackVelocity() {
  let samples: { at: number; pos: number }[] = []
  return {
    add(pos: number, at: number) {
      samples = [...samples.filter((s) => at - s.at <= WINDOW_MS), { at, pos }]
    },
    read(now: number) {
      const recent = samples.filter((s) => now - s.at <= WINDOW_MS)
      const first = recent[0]
      const last = recent.at(-1)
      if (!first || !last || last.at === first.at) return 0
      return (last.pos - first.pos) / (last.at - first.at)
    },
  }
}

/** A flick this fast counts however short it was. */
const FLICK = 0.5

/**
 * Whether letting go here carries the drag through (1 or -1, its direction) or lets
 * it fall back (0): past the threshold, or flicked the same way it was dragged.
 */
export function releaseDirection(offset: number, velocity: number, threshold: number): 1 | 0 | -1 {
  const dir = Math.sign(offset) as 1 | 0 | -1
  // Thrown back the other way at the end: changed their mind, even past the threshold
  if (Math.abs(velocity) > FLICK && Math.sign(velocity) !== dir) return 0
  if (Math.abs(offset) >= threshold) return dir
  return Math.abs(velocity) > FLICK && Math.abs(offset) > 24 ? dir : 0
}

/** The element's vertical shift right now, mid-transition included. */
export function currentShift(el: HTMLElement): number {
  const { transform } = getComputedStyle(el)
  if (!transform || transform === 'none') return 0
  return new DOMMatrixReadOnly(transform).m42
}
