import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test'

const MAILPIT = process.env.MAILPIT ?? 'http://localhost:8025'
export const PASSWORD = 'e2e-password-2026'

/** 每次跑都用新的邮箱，不受上次留下的数据影响 */
export const uniqueEmail = (name: string) => `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.test`

/** 从 Mailpit 里找发给这个邮箱的最新一封验证邮件，取出 token */
export async function verificationToken(request: APIRequestContext, email: string) {
  for (let i = 0; i < 40; i++) {
    const list = await (await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=1`)).json()
    const id = list.messages?.[0]?.ID
    if (id) {
      const message = await (await request.get(`${MAILPIT}/api/v1/message/${id}`)).json()
      const match = /token=([A-Za-z0-9_-]+)/.exec(message.Text)
      if (match) return match[1]
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Mailpit 里没有发给 ${email} 的验证邮件`)
}

/** 通过注册页面注册，再打开邮件里的验证链接。完成后已登录 */
export async function registerThroughUi(page: Page, displayName: string) {
  const email = uniqueEmail('user')
  await page.goto('/register')
  await page.getByLabel('你的名字').fill(displayName)
  await page.getByLabel('邮箱').fill(email)
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD)
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: '创建账号' }).click()
  await expect(page.getByRole('heading', { name: '查收邮件' })).toBeVisible()
  await page.goto(`/verify-email?token=${await verificationToken(page.request, email)}`)
  return email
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
