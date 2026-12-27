export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const READ_TIMEOUT = 30_000

let csrfToken = ''

export function setCsrfToken(token: string) {
  csrfToken = token
}

export type Query = Record<string, string | number | boolean | null | undefined>

export function buildUrl(path: string, query: Query = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const search = params.toString()
  return `/api${path}${search ? `?${search}` : ''}`
}

async function readError(response: Response): Promise<ApiError> {
  // The web server answers with these while the api behind it is starting or stopped.
  const fallback = [502, 503, 504].includes(response.status)
    ? 'Tally is starting up or has stopped. Try again in a moment.'
    : "Tally couldn't finish that. Try again in a moment."
  const body: unknown = await response.json().catch(() => null)
  const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null
  // Matches the line in the server's log that says what really happened.
  const reference =
    body && typeof body === 'object' && 'request_id' in body
      ? ` (Reference ${String(body.request_id)})`
      : ''
  if (typeof detail === 'string') {
    const code = body && typeof body === 'object' && 'code' in body ? String(body.code) : undefined
    return new ApiError(response.status, detail + reference, code)
  }
  if (Array.isArray(detail) && detail[0] && typeof detail[0].msg === 'string') {
    return new ApiError(response.status, detail[0].msg)
  }
  return new ApiError(response.status, fallback + reference)
}

interface RequestOptions {
  query?: Query
  body?: unknown
}

export async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  { query, body }: RequestOptions = {},
): Promise<T> {
  // Written out in full here, so that the bundler can leave the unused branch out of the build.
  if (import.meta.env.VITE_STATIC_DEMO === 'true') {
    const { readSavedData } = await import('@/demo/saved-data')
    return (await readSavedData(method, path, query)) as T
  }
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken
  const isForm = body instanceof FormData
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'

  const response = await send(buildUrl(path, query), {
    method,
    headers,
    body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
    // Only reads, because a sync or import may take longer and would carry on regardless.
    signal: method === 'GET' ? AbortSignal.timeout(READ_TIMEOUT) : undefined,
  })
  return (response.status === 204 ? undefined : await response.json()) as T
}

async function send(url: string, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, { ...init, credentials: 'same-origin' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new ApiError(0, 'Tally is taking too long to answer. Try again in a moment.')
    }
    if (init.signal?.aborted) throw error
    throw new ApiError(0, "Can't reach Tally. Check that it's running, then try again.")
  }
  if (!response.ok) throw await readError(response)
  return response
}

/** Posts JSON and yields each line of the answer as soon as it arrives. */
export async function* streamLines<T>(
  path: string,
  body: unknown,
  signal: AbortSignal,
): AsyncGenerator<T> {
  const response = await send(buildUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body),
    signal,
  })
  const reader = response.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let waiting = ''
  for (;;) {
    const { done, value } = await reader.read()
    waiting += decoder.decode(value, { stream: !done })
    const lines = waiting.split('\n')
    waiting = done ? '' : (lines.pop() ?? '')
    for (const line of lines) if (line.trim()) yield JSON.parse(line) as T
    if (done) return
  }
}
