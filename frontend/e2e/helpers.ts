import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, request as playwrightRequest, type APIRequestContext, type Browser, type Page } from '@playwright/test'

const MAILPIT = process.env.MAILPIT ?? 'http://localhost:8025'
/** 接口地址：和页面同一个地址（Vite 转发 /api 给后端） */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'
export const PASSWORD = 'e2e-password-2026'
/** 开发用的平台管理员，也是 dev 公司的超级管理员（后端启动时建好，见 PlatformBootstrap） */
export const DEV_ADMIN = 'admin@dev'
const DEV_ADMIN_FILE = fileURLToPath(new URL('../../backend/data/dev-admin.properties', import.meta.url))

/** 每次跑都用新的邮箱，不受上次留下的数据影响 */
export const uniqueEmail = (name: string) => `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`

/** admin@dev 的密码：后端第一次启动时生成在 backend/data/dev-admin.properties。只在内存里用，不打印 */
export function devAdminPassword() {
  let text: string
  try {
    text = readFileSync(DEV_ADMIN_FILE, 'utf8')
  } catch {
    throw new Error(`找不到 ${DEV_ADMIN_FILE}：先启动后端（第一次启动时会生成开发管理员的密码）`)
  }
  const line = text.split(/\r?\n/).find((l) => l.trim().startsWith('password='))
  const password = line?.slice(line.indexOf('=') + 1).trim()
  if (!password) throw new Error(`${DEV_ADMIN_FILE} 里没有 password=：删掉这个文件再启动一次后端`)
  return password
}

/**
 * 从 Mailpit 里找发给这个邮箱的最新一封登录信息邮件，取出用户名和临时密码
 * （纯文本里一行一项：「用户名：hms@kunzz」「临时密码：…」，英文邮件是 Username: / Temporary password:）。
 * 最多等 10 秒。
 */
export async function credentialsFromMail(request: APIRequestContext, email: string) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const query = encodeURIComponent(`to:"${email}"`)
    const list = await (await request.get(`${MAILPIT}/api/v1/search?query=${query}&limit=5`)).json()
    for (const summary of list.messages ?? []) {
      const message = await (await request.get(`${MAILPIT}/api/v1/message/${summary.ID}`)).json()
      const username = /(?:用户名：|Username: )(\S+)/.exec(message.Text)?.[1]
      const tempPassword = /(?:临时密码：|Temporary password: )(\S+)/.exec(message.Text)?.[1]
      if (username && tempPassword) return { username, tempPassword }
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`10 秒内 Mailpit 里没有发给 ${email} 的登录信息邮件（邮件限流的话清 Redis 的 chat:limit:mail:*）`)
}

/** 一个独立的接口客户端（自己的 Cookie），相当于另一台设备。写请求自动带 CSRF 令牌 */
export async function apiDevice() {
  const context = await playwrightRequest.newContext({ baseURL: BASE_URL })
  async function csrf() {
    const find = async () => (await context.storageState()).cookies.find((c) => c.name === 'XSRF-TOKEN')?.value
    if (!(await find())) await context.get('/api/auth/csrf')
    return decodeURIComponent((await find()) ?? '')
  }
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = method === 'GET' ? {} : { 'X-XSRF-TOKEN': await csrf() }
    const res = await context.fetch(path, { method, headers, data: body })
    if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${await res.text()}`)
    const text = await res.text()
    return (text ? JSON.parse(text) : null) as T
  }
  return {
    get: <T>(path: string) => call<T>('GET', path),
    post: <T>(path: string, body?: unknown) => call<T>('POST', path, body ?? {}),
    login: (username: string, password: string) =>
      call<{ policyAccepted: boolean; mustChangePassword: boolean }>('POST', '/api/auth/login', { username, password }),
    dispose: () => context.dispose(),
  }
}

/** admin@dev 登录好的接口客户端 */
export async function devAdmin() {
  const admin = await apiDevice()
  await admin.login(DEV_ADMIN, devAdminPassword())
  return admin
}

/** 用邮件里的临时密码登录，把密码设成 PASSWORD；还没同意当前隐私说明的（平台建的超级管理员）顺便同意 */
export async function setOwnPassword(request: APIRequestContext, email: string) {
  const { username, tempPassword } = await credentialsFromMail(request, email)
  const device = await apiDevice()
  await device.login(username, tempPassword)
  await device.post('/api/me/password/initial', { newPassword: PASSWORD })
  const me = await device.get<{ policyAccepted: boolean }>('/api/me')
  if (!me.policyAccepted) {
    const policy = await device.get<{ version: string }>('/api/privacy/policy')
    await device.post('/api/me/consents', { policyVersion: policy.version })
  }
  await device.dispose()
  return username
}

/**
 * dev 公司的新员工：申请 → admin@dev 批准（用户名 e + 时间戳后 8 位）→ 读邮件 → 临时密码登录 → 密码设成 PASSWORD。
 * 返回完整的登录名（e12345678@dev）
 */
export async function newEmployee(request: APIRequestContext, displayName: string) {
  const email = uniqueEmail('e2e')
  const applicant = await apiDevice()
  const policy = await applicant.get<{ version: string }>('/api/privacy/policy')
  await applicant.post('/api/companies/dev/applications', { displayName, email, locale: 'zh-CN', policyVersion: policy.version })
  await applicant.dispose()

  const admin = await devAdmin()
  const applications = await admin.get<{ id: string; email: string }[]>('/api/admin/applications')
  const application = applications.find((a) => a.email === email)
  if (!application) throw new Error(`申请列表里没有 ${email}`)
  // 几个测试文件同时跑，两个人可能在同一毫秒批准：用户名撞了（409）就隔一毫秒再试
  for (let attempt = 1; ; attempt++) {
    const name = `e${String(Date.now()).slice(-8)}`
    try {
      await admin.post(`/api/admin/applications/${application.id}/approve`, { username: name })
      break
    } catch (e) {
      if (attempt >= 3 || !String(e).includes('→ 409')) throw e
      await new Promise((r) => setTimeout(r, 1 + Math.random() * 20))
    }
  }
  await admin.dispose()

  const username = await setOwnPassword(request, email)
  return { username, password: PASSWORD, email }
}

/** 在登录页用用户名和密码登录 */
export async function signInThroughUi(page: Page, username: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('用户名').fill(username)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  // 密码哈希比较慢，两个测试文件同时跑时登录要好几秒
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 })
}

/** 新开一个浏览器上下文，相当于另一台设备 */
export async function newDevice(browser: Browser) {
  const context = await browser.newContext()
  return { context, page: await context.newPage() }
}

/** 页面自己的接口调用（带上登录 Cookie 和 CSRF 令牌） */
export async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ({ method, path, body }) => {
      if (!document.cookie.includes('XSRF-TOKEN=')) await fetch('/api/auth/csrf', { credentials: 'include' })
      const token = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='))!.split('=')[1])
      const res = await fetch(path, {
        method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`)
      return res.status === 204 || res.status === 202 ? null : res.json()
    },
    { method, path, body },
  ) as Promise<T>
}
