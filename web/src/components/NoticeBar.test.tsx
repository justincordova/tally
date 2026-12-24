import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dismissNotice, holdNotice, releaseNotice, showNotice, useNotice } from '@/lib/notice'

function Message() {
  return <p>{useNotice()?.message ?? 'nothing'}</p>
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  act(() => dismissNotice())
  vi.useRealTimers()
})
const wait = (time: number) => act(() => vi.advanceTimersByTime(time))

it('leaves by itself, but not while someone is reading it', () => {
  render(<Message />)
  act(() => showNotice({ message: 'Saved.', tone: 'info' }))
  wait(7000)
  act(holdNotice)
  wait(60_000)
  expect(screen.getByText('Saved.')).toBeInTheDocument()
  act(releaseNotice)
  wait(3000)
  expect(screen.getByText('nothing')).toBeInTheDocument()
})

it('keeps errors until they are dismissed', () => {
  render(<Message />)
  act(() => showNotice({ message: 'That failed.', tone: 'error' }))
  wait(600_000)
  expect(screen.getByText('That failed.')).toBeInTheDocument()
})
