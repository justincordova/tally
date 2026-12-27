import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { showNotice } from '@/lib/notice'
import { setSidebarFolded, setTheme } from '@/lib/preferences'
import { renderRoute } from '@/test/render'

afterEach(() => {
  setSidebarFolded(false)
  setTheme('system')
})

async function openApp() {
  const page = renderRoute('/budgets')
  await screen.findByRole('heading', { level: 1, name: 'Budgets' })
  return page
}

it('opens settings and logs out from the account menu', async () => {
  const { api, router, user } = await openApp()
  const [account] = screen.getAllByRole('button', { name: /account/i })
  if (!account) throw new Error('There is no account button.')
  await user.click(account)
  await user.click(await screen.findByRole('menuitem', { name: 'Settings' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/settings'))
  await user.click(account)
  await user.click(await screen.findByRole('menuitem', { name: 'Log out' }))
  await waitFor(() => expect(api.callsTo('POST /auth/logout')).toHaveLength(1))
})

it('jumps to a page or searches from the command menu', async () => {
  const { router, user } = await openApp()
  await user.keyboard('{Control>}k{/Control}')
  await user.keyboard('recur{Enter}')
  await waitFor(() => expect(router.state.location.pathname).toBe('/recurring'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.keyboard('{Control>}k{/Control}')
  await user.keyboard('coffee{Enter}')
  await waitFor(() => expect(router.state.location.href).toBe('/activity?q=coffee'))
})

it('folds the sidebar with [ but not while typing', async () => {
  const { user } = await openApp()
  await user.keyboard('[[')
  expect(document.documentElement.dataset.sidebar).toBe('mini')
  await user.keyboard('{Control>}k{/Control}')
  await user.keyboard('[[')
  expect(document.documentElement.dataset.sidebar).toBe('mini')
})

it('gives focus back when the command menu closes', async () => {
  const { user } = await openApp()
  const month = screen.getByRole('button', { name: 'Previous month' })
  month.focus()
  await user.keyboard('{Control>}k{/Control}{Escape}')
  await waitFor(() => expect(month).toHaveFocus())
})

it('changes the theme in the account menu from the keyboard', async () => {
  const { user } = await openApp()
  screen.getAllByRole('button', { name: /your account/i })[0]?.focus()
  await user.keyboard('{Enter}')
  await screen.findByRole('menuitem', { name: 'Settings' })
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}')
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('tally-theme')).toBe('dark')
  expect(screen.getByRole('menuitemradio', { name: 'Dark' })).toBeChecked()
})

it('keeps focus on the link when leaving the review inbox', async () => {
  const { user } = renderRoute('/review')
  await screen.findByRole('list', { name: 'Transactions to review' })
  const link = screen.getByRole('link', { name: 'Recurring' })
  await user.click(link)
  await screen.findByRole('heading', { level: 1, name: 'Recurring' })
  expect(link).toHaveFocus()
})

it('finds categories and accounts from the command menu', async () => {
  const { router, user } = await openApp()
  await user.keyboard('{Control>}k{/Control}')
  await user.keyboard('everyday')
  expect(await screen.findByRole('option', { name: 'Everyday Checking Account' })).toBeVisible()
  await user.clear(screen.getByRole('combobox'))
  await user.keyboard('dining{Enter}')
  await waitFor(() => expect(router.state.location.href).toBe('/activity?category=2'))
})

it('undoes what the notice offers with Ctrl+Z, except while typing', async () => {
  const { user } = renderRoute('/activity')
  const search = await screen.findByRole('searchbox', { name: 'Search transactions' })
  const run = vi.fn()
  act(() => showNotice({ message: 'Done.', tone: 'info', action: { label: 'Undo', run } }))
  await user.click(search)
  await user.keyboard('{Control>}z{/Control}')
  expect(run).not.toHaveBeenCalled()
  act(() => search.blur())
  await user.keyboard('{Control>}z{/Control}')
  expect(run).toHaveBeenCalledOnce()
  expect(screen.queryByText('Done.')).not.toBeInTheDocument()
})
