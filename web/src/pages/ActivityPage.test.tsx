import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { transactionRoutes } from '@/test/api'
import { makeTransaction } from '@/test/fixtures'
import { renderRoute } from '@/test/render'

async function openActivity() {
  const page = renderRoute('/activity', transactionRoutes([makeTransaction({ id: 1 })]))
  await page.user.click(await screen.findByRole('button', { name: 'Filters' }))
  return page
}

it('keeps a date in its box while the year is being typed', async () => {
  const { router } = await openActivity()
  const from = screen.getByLabelText('From')
  fireEvent.focus(from)
  fireEvent.change(from, { target: { value: '0002-12-01' } })
  await new Promise((resolve) => setTimeout(resolve, 350))
  expect(from).toHaveValue('0002-12-01')
  expect(router.state.location.search).toEqual({})

  fireEvent.change(from, { target: { value: '2026-12-01' } })
  await waitFor(() => expect(router.state.location.search).toEqual({ from: '2026-12-01' }))
})

it('explains an amount it cannot read and keeps the text', async () => {
  const { router, user } = await openActivity()
  const min = screen.getByLabelText('At least')
  await user.type(min, '12.505')
  await user.tab()
  expect(min).toHaveValue('12.505')
  expect(min).toHaveAccessibleDescription('Enter an amount like 1,200.50.')
  expect(router.state.location.search).not.toEqual({ min: '12.505' })
})
