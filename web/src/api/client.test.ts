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

it('adds the reference from the server log to unexpected errors', async () => {
  stubFetch(new Response('{"detail":"That failed.","request_id":"ab12"}', { status: 500 }))
  await expect(request('GET', '/accounts')).rejects.toThrow('That failed. (Reference ab12)')
})

it('explains a request that takes too long or never arrives', async () => {
  const fetchMock = vi.fn().mockRejectedValue(new DOMException('', 'TimeoutError'))
  vi.stubGlobal('fetch', fetchMock)
  await expect(request('GET', '/accounts')).rejects.toThrow('Tally is taking too long to answer.')
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
  await expect(request('GET', '/accounts')).rejects.toThrow("Can't reach Tally.")
})

it('says when the api behind the web server is down', async () => {
  stubFetch(new Response('<html>Bad gateway</html>', { status: 502 }))
  await expect(request('GET', '/accounts')).rejects.toThrow('Tally is starting up or has stopped.')
})
