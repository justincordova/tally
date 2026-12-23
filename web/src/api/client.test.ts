import { afterEach, expect, it, vi } from 'vitest'
import { request, setCsrfToken } from '@/api/client'

afterEach(() => vi.unstubAllGlobals())

function stubFetch(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

it('sends the CSRF token only on requests that change data', async () => {
  setCsrfToken('secret')
  const fetchMock = stubFetch(new Response('{}'))
  await request('GET', '/accounts', { query: { search: 'a b', empty: '' } })
  expect(fetchMock).toHaveBeenLastCalledWith(
    '/api/accounts?search=a+b',
    expect.objectContaining({ headers: {} }),
  )
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
  await request('DELETE', '/rules/1')
  expect(fetchMock.mock.lastCall?.[1].headers).toEqual({ 'X-CSRF-Token': 'secret' })
})

it("shows the server's message and code", async () => {
  stubFetch(new Response('{"detail":"Already linked.","code":"duplicate"}', { status: 409 }))
  await expect(request('POST', '/plaid/items')).rejects.toMatchObject({
    status: 409,
    message: 'Already linked.',
    code: 'duplicate',
  })
})
