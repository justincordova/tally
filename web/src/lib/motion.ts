const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** jsdom has no animation support, so tests see the end state at once. */
const canAnimate = () => typeof Element.prototype.animate === 'function' && !prefersReducedMotion()

/** Leaves a copy of a removed element on screen while it plays its exit. */
export function playExit(elements: (HTMLElement | null)[]) {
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

/** Leaves copies of approved rows in place while they fade, above the rows sliding up. */
export function leaveApproved(list: HTMLElement | null, ids: number[]) {
  const parent = list?.parentElement
  if (!list || !parent || !canAnimate()) return
  const layer = list.cloneNode(false) as HTMLElement
  layer.removeAttribute('aria-label')
  layer.setAttribute('aria-hidden', 'true')
  layer.inert = true
  layer.style.cssText = `position:absolute;top:${list.offsetTop}px;left:${list.offsetLeft}px;width:${list.offsetWidth}px;margin:0;pointer-events:none;z-index:2`
  for (const id of ids) {
    const row = list.querySelector<HTMLElement>(`:scope > [data-row="${id}"]`)
    if (!row) continue
    const copy = row.cloneNode(true) as HTMLElement
    copy.removeAttribute('data-row')
    copy.removeAttribute('tabindex')
    copy.classList.add('row-approved')
    copy.style.cssText = `position:absolute;top:${row.offsetTop - list.offsetTop}px;width:100%`
    layer.append(copy)
  }
  parent.append(layer)
  setTimeout(() => layer.remove(), 400)
}
