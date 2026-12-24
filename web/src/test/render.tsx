import type { ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { createQueryClient } from '@/api/query-client'
import { sessionQuery } from '@/api/session'
import { createAppRouter } from '@/router'
import { fakeApi, type Routes } from '@/test/api'
import { session } from '@/test/fixtures'

/** Renders one component with a fake API behind it. */
export function renderWithApi(ui: ReactNode, routes?: Routes) {
  const api = fakeApi(routes)
  const user = userEvent.setup()
  render(<QueryClientProvider client={createQueryClient()}>{ui}</QueryClientProvider>)
  return { api, user }
}

/** Opens the logged-in app at a path, with a fake API behind it. */
export function renderRoute(path: string, routes?: Routes) {
  const api = fakeApi(routes)
  const user = userEvent.setup()
  const client = createQueryClient()
  client.setQueryData(sessionQuery.queryKey, session)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { api, user, router, client }
}

/** Opens a dropdown and picks one of its options by name. */
export async function pick(user: UserEvent, dropdown: HTMLElement, name: string) {
  await user.click(dropdown)
  await user.click(await screen.findByRole('option', { name }))
}
