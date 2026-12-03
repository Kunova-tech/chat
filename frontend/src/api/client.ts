// 所有接口调用都经过这里：带上登录 Cookie 和 CSRF 令牌，出错时统一抛出 ApiError

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string>
  readonly retryAfter?: number

  constructor(status: number, code: string, fields: Record<string, string> = {}, retryAfter?: number) {
    super(`API ${status} ${code}`)
    this.status = status
    this.code = code
    this.fields = fields
    this.retryAfter = retryAfter
  }
}

function csrfToken(): string | undefined {
  const raw = document.cookie
    .split('; ')
    .find((c) => c.startsWith('XSRF-TOKEN='))
    ?.split('=')[1]
  return raw ? decodeURIComponent(raw) : undefined
}

/** 第一次写请求前先拿 XSRF-TOKEN Cookie */
async function ensureCsrf() {
  if (!csrfToken()) await fetch('/api/auth/csrf', { credentials: 'include' })
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  if (method !== 'GET') await ensureCsrf()

  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const token = csrfToken()
  if (token && method !== 'GET') headers.set('X-XSRF-TOKEN', token)

  let res: Response
  try {
    res = await fetch(path, { ...init, method, headers, credentials: 'include' })
  } catch {
    throw new ApiError(0, 'network')
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    const retry = res.headers.get('Retry-After')
    throw new ApiError(res.status, body.code ?? 'unknown', body.fields ?? {}, retry ? Number(retry) : undefined)
  }
  return res.status === 204 || res.status === 202 ? (undefined as T) : ((await res.json()) as T)
}

export const post = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })

export const patch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: 'PATCH', body: JSON.stringify(body) })

export const put = <T>(path: string, body: unknown) =>
  api<T>(path, { method: 'PUT', body: JSON.stringify(body) })

export const del = <T = void>(path: string) => api<T>(path, { method: 'DELETE' })
