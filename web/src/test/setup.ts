import { afterEach, vi } from 'vitest'
import { cleanup, configure } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { dismissNotice } from '@/lib/notice'

// Pages load on demand, and the first load is slow when every test file runs at once.
configure({ asyncUtilTimeout: 10_000 })
vi.setConfig({ testTimeout: 30_000 })

// Browser features the app relies on that jsdom doesn't have.
class FakeResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = FakeResizeObserver
window.scrollTo = () => {}
Element.prototype.scrollIntoView = () => {}
Element.prototype.hasPointerCapture = () => false
window.matchMedia = (media) =>
  Object.assign(new EventTarget(), {
    matches: false,
    media,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
  })

// Newer Node versions define an empty localStorage that hides the one from jsdom.
const stored = new Map<string, string>()
const storage: Storage = {
  get length() {
    return stored.size
  },
  key: (index) => [...stored.keys()][index] ?? null,
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => void stored.set(key, value),
  removeItem: (key) => void stored.delete(key),
  clear: () => stored.clear(),
}
Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })

// Unmount React trees and clear shared state after every test.
afterEach(async () => {
  cleanup()
  // Dialogs return focus just after they close, which must not reach the next test.
  await new Promise((resolve) => setTimeout(resolve))
  dismissNotice()
  localStorage.clear()
  vi.unstubAllGlobals()
})
