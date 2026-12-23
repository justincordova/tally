export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

let csrfToken = ''

export function setCsrfToken(token: string) {
  csrfToken = token
}

export type Query = Record<string, string | number | boolean | null | undefined>

function buildUrl(path: string, query: Query = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const search = params.toString()
  return `/api${path}${search ? `?${search}` : ''}`
}

async function readError(response: Response): Promise<ApiError> {
  const fallback = "Tally couldn't finish that. Try again in a moment."
  const body: unknown = await response.json().catch(() => null)
  const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null
  if (typeof detail === 'string') {
    const code = body && typeof body === 'object' && 'code' in body ? String(body.code) : undefined
    return new ApiError(response.status, detail, code)
  }
  if (Array.isArray(detail) && detail[0] && typeof detail[0].msg === 'string') {
    return new ApiError(response.status, detail[0].msg)
  }
  return new ApiError(response.status, fallback)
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

  let response: Response
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      credentials: 'same-origin',
      body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, "Can't reach Tally. Check that it's running, then try again.")
  }
  if (!response.ok) throw await readError(response)
  return (response.status === 204 ? undefined : await response.json()) as T
}
