import { screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { setSidebarFolded } from '@/lib/preferences'
import { renderRoute } from '@/test/render'

afterEach(() => setSidebarFolded(false))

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
  await user.click(await screen.findByRole('menuitem', { name: 'Profile' }))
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
