// 所有接口调用都经过这里：带上登录 Cookie 和 CSRF 令牌，出错时统一抛出 ApiError

export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(status: number, code?: string) {
    super(`API ${status}${code ? ` ${code}` : ''}`)
    this.status = status
    this.code = code
  }
}

function csrfToken(): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith('XSRF-TOKEN='))
    ?.split('=')[1]
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const token = csrfToken()
  if (token) headers.set('X-XSRF-TOKEN', decodeURIComponent(token))

  const res = await fetch(path, { ...init, headers, credentials: 'include' })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new ApiError(res.status, body.code)
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
}
