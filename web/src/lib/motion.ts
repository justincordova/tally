const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** jsdom has no animation support, so tests see the end state at once. */
const canAnimate = () => typeof Element.prototype.animate === 'function' && !prefersReducedMotion()

let instantTimer: ReturnType<typeof setTimeout> | undefined

/** Makes what a shortcut opens or changes appear at once. Lasts longer than any entrance. */
export function skipMotion() {
  clearTimeout(instantTimer)
  document.documentElement.dataset.instant = ''
  instantTimer = setTimeout(() => delete document.documentElement.dataset.instant, 400)
}

/**
 * Leaves a copy of a removed element on screen while it plays its exit. Use `inPlace` for an
 * element that is positioned by its parent, because the copy sits directly in the page.
 */
export function playExit(elements: (HTMLElement | null)[], { inPlace = false } = {}) {
  if (!canAnimate()) return
  const pairs = elements
    .filter((element) => element !== null)
    .map((element) => {
      const copy = element.cloneNode(true) as HTMLElement
      copy.dataset.state = 'closed'
      copy.inert = true
      copy.removeAttribute('role')
      copy.style.pointerEvents = 'none'
      // Dragging a sheet turns its animation off.
      copy.style.animation = ''
      if (inPlace) {
        const { left, top, width } = element.getBoundingClientRect()
        Object.assign(copy.style, {
          position: 'fixed',
          zIndex: '60',
          left: `${left}px`,
          top: `${top}px`,
          width: `${width}px`,
        })
      }
      return { element, copy, scrolled: element.querySelector('[data-scroll]')?.scrollTop ?? 0 }
    })
  // React may only be re-running effects, in which case the original is still there.
  queueMicrotask(() => {
    for (const { element, copy, scrolled } of pairs) {
      if (element.isConnected) continue
      document.body.append(copy)
      copy.querySelector('[data-scroll]')?.scrollTo(0, scrolled)
      const done = () => copy.remove()
      Promise.all(copy.getAnimations().map(({ finished }) => finished)).then(done, done)
    }
  })
}

/** Slides rows to their new places after a list changes. Call before and after the change. */
export function measureRows(list: HTMLElement | null): Map<string, number> {
  const tops = new Map<string, number>()
  for (const row of list?.querySelectorAll<HTMLElement>(':scope > [data-row]') ?? []) {
    tops.set(row.dataset.row ?? '', row.offsetTop)
  }
  return tops
}

export function slideRows(list: HTMLElement | null, before: Map<string, number>) {
  if (!canAnimate()) return
  for (const row of list?.querySelectorAll<HTMLElement>(':scope > [data-row]') ?? []) {
    const from = before.get(row.dataset.row ?? '')
    if (from === undefined || from === row.offsetTop) continue
    row.animate([{ transform: `translateY(${from - row.offsetTop}px)` }, { transform: 'none' }], {
      duration: 240,
      easing: EASE_OUT,
    })
  }
}
