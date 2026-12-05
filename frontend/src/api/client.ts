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

/** 任何接口回「必须先改密码」（403 password_change_required）时调用；由 RootLayout 登记，用来把过期的标签页送去改密码 */
let onPasswordChangeRequired: (() => void) | null = null
export function setPasswordChangeHandler(handler: (() => void) | null) {
  onPasswordChangeRequired = handler
}

/**
 * 登录以后的接口回 401（会话没了：被停用、被重发临时密码、公司停用、过期）时调用；由 RootLayout 登记，
 * 用来把开着的标签页送回登录页。登录、找回密码这些 /api/auth/ 接口回 401 是正常的答案，不算；
 * GET /api/me 自己就会把「没登录」交给守卫，也不算
 */
let onUnauthenticated: (() => void) | null = null
export function setUnauthenticatedHandler(handler: (() => void) | null) {
  onUnauthenticated = handler
}

const kicksOut = (path: string, method: string) => !path.startsWith('/api/auth/') && !(path === '/api/me' && method === 'GET')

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
  // 上传文件（FormData）时不能写死类型：浏览器要自己加 multipart 的分隔符
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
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
    if (res.status === 403 && body.code === 'password_change_required') onPasswordChangeRequired?.()
    if (res.status === 401 && kicksOut(path, method)) onUnauthenticated?.()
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
