import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, request as playwrightRequest, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test'

const MAILPIT = process.env.MAILPIT ?? 'http://localhost:8025'
/** 接口地址：和页面同一个地址（Vite 转发 /api 给后端） */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'
export const PASSWORD = 'E2e-password-2026'
/** 开发用的管理员（后端第一次启动时建好，密码在 backend/data/dev-admin.properties） */
export const DEV_ADMIN = 'admin@chat.test'
const DEV_ADMIN_FILE = fileURLToPath(new URL('../../backend/data/dev-admin.properties', import.meta.url))

/** 每次跑都用新的邮箱，不受上次留下的数据影响 */
export const uniqueEmail = (name: string) => `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`

/** admin@chat.test 的密码：后端第一次启动时生成在 backend/data/dev-admin.properties。只在内存里用，不打印 */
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
 * 从 Mailpit 里找发给这个邮箱的最新一封登录信息邮件，取出临时密码
 * （纯文本里是「临时密码：xxx」或「Temporary password: xxx」）。最多等 10 秒。
 */
export async function tempPasswordFromMail(request: APIRequestContext, email: string): Promise<string> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const query = encodeURIComponent(`to:"${email}"`)
    const list = await (await request.get(`${MAILPIT}/api/v1/search?query=${query}&limit=5`)).json()
    for (const summary of list.messages ?? []) {
      const message = await (await request.get(`${MAILPIT}/api/v1/message/${summary.ID}`)).json()
      const found = /(?:临时密码：|Temporary password: )(\S+)/.exec(message.Text)?.[1]
      if (found) return found
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`10 秒内 Mailpit 里没有发给 ${email} 的临时密码邮件（邮件限流的话清 Redis 的 chat:limit:mail:*）`)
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
    put: <T>(path: string, body?: unknown) => call<T>('PUT', path, body ?? {}),
    del: <T>(path: string) => call<T>('DELETE', path),
    login: (email: string, password: string) =>
      call<{ policyAccepted: boolean }>('POST', '/api/auth/login', { email, password }),
    dispose: () => context.dispose(),
  }
}

/** admin@chat.test 登录好的接口客户端 */
export async function devAdmin() {
  const admin = await apiDevice()
  await admin.login(DEV_ADMIN, devAdminPassword())
  return admin
}

/** kunzz 里要有这个中文名的部门（部门只能从「部门」页的列表里选，空库上先建一个） */
export async function ensureDepartment(nameZh: string) {
  const admin = await devAdmin()
  try {
    const list = await admin.get<{ nameZh: string | null }[]>('/api/admin/departments')
    if (!list.some((d) => d.nameZh === nameZh)) await admin.post('/api/admin/departments', { nameZh, nameEn: null })
  } finally {
    await admin.dispose()
  }
}

/** 部门框只能选不能打：点开列表，点那一项 */
export async function pickDepartment(scope: Locator, name: string) {
  await scope.getByLabel('部门').click()
  await scope.page().getByRole('option', { name, exact: true }).click()
}

/** 员工资料里的部门能选几个：点「选部门」（还没有部门时）或「加部门」，点那一项 */
export async function addDepartment(scope: Locator, name: string) {
  await scope.getByRole('group', { name: '部门' }).getByRole('button', { name: /^(选|加)部门$/ }).click()
  await scope.page().getByRole('option', { name, exact: true }).click()
}

/** 用邮件里的临时密码登录，换成 PASSWORD；还没同意当前隐私说明的顺便同意。返回他的用户 id */
export async function setOwnPassword(request: APIRequestContext, email: string): Promise<string> {
  const temp = await tempPasswordFromMail(request, email)
  const device = await apiDevice()
  await device.login(email, temp)
  await device.post('/api/me/password/initial', { newPassword: PASSWORD })
  const me = await device.get<{ id: string; policyAccepted: boolean }>('/api/me')
  if (!me.policyAccepted) {
    const policy = await device.get<{ version: string }>('/api/privacy/policy')
    await device.post('/api/me/consents', { policyVersion: policy.version })
  }
  await device.dispose()
  return me.id
}

/** 公司里的新员工：admin@chat.test 添加 → 读邮件里的临时密码登录 → 密码换成 PASSWORD。用邮箱登录 */
export async function newEmployee(request: APIRequestContext, displayName: string) {
  const email = uniqueEmail('e2e')
  const admin = await devAdmin()
  await admin.post('/api/admin/employees', { displayName, email, locale: 'zh-CN' })
  await admin.dispose()

  const id = await setOwnPassword(request, email)
  return { password: PASSWORD, email, id }
}

/**
 * 超级管理员（admin@chat.test）开一家新公司（名字带时间，不会重）和它的第一位管理员 →
 * 读邮件里的临时密码登录 → 密码换成 PASSWORD。返回公司 id 和管理员（用邮箱登录）。
 * 公司不能删，每次跑会留下几家 e2e 公司
 */
export async function platformCreatesCompany(request: APIRequestContext, name = `e2e 公司 ${Date.now()}`) {
  const email = uniqueEmail('e2e-boss')
  const top = await devAdmin()
  try {
    const created = await top.post<{ company: { id: string } }>('/api/platform/companies', {
      name,
      adminName: `${name} 管理员`,
      adminEmail: email,
    })
    const id = await setOwnPassword(request, email)
    return { companyId: created.company.id, name, admin: { email, password: PASSWORD, id } }
  } finally {
    await top.dispose()
  }
}

/** 管理员建一个团队，加上成员和负责人（负责人也是成员）。返回团队 id。团队只有管理员能建，所以走管理员的接口 */
export async function adminCreatesTeam(
  name: string,
  memberIds: string[],
  leaderIds: string[] = [],
): Promise<string> {
  const admin = await devAdmin()
  try {
    const team = await admin.post<{ id: string }>('/api/teams', { name, memberIds, leaderIds })
    await addToGeneral(admin, team.id, memberIds)
    return team.id
  } finally {
    await admin.dispose()
  }
}

/**
 * 默认频道只自动放负责人：建团队的管理员（自动是负责人）像负责人那样把成员拉进默认频道，
 * 测试里大家照旧在「综合」里聊。要测「普通成员不自动进综合」的测试自己用接口建团队
 */
async function addToGeneral(admin: Awaited<ReturnType<typeof devAdmin>>, teamId: string, userIds: string[]) {
  if (userIds.length === 0) return
  const channels = await admin.get<{ id: string; isDefault: boolean }[]>(`/api/teams/${teamId}/conversations`)
  const general = channels.find((c) => c.isDefault)
  if (general) await admin.post(`/api/conversations/${general.id}/members`, { userIds })
}

/** 管理员把人加进已有的团队（作为普通成员），再拉进默认频道 */
export async function adminAddsTeamMembers(teamId: string, userIds: string[]) {
  const admin = await devAdmin()
  try {
    await admin.post(`/api/teams/${teamId}/members`, { userIds, role: 'member' })
    await addToGeneral(admin, teamId, userIds)
  } finally {
    await admin.dispose()
  }
}

/** 在登录页用邮箱和密码登录 */
export async function signInThroughUi(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('邮箱').fill(email)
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

/**
 * 做一件会改顺序、改置顶的事（松手、点「按时间排」），等服务器存好才往下走。
 * 界面是先改了再存的：看到新顺序就马上刷新，请求会被刷新掐断，顺序没存上
 */
export async function orderSaved(page: Page, change: () => Promise<unknown>) {
  const saved = page.waitForResponse(
    (r) => ['PUT', 'DELETE'].includes(r.request().method()) && /(order|\/pin)$/.test(new URL(r.url()).pathname),
    { timeout: 10_000 },
  )
  await Promise.all([saved, change()])
}

/**
 * 在页面上点「新聊天」，按邮箱找到同事（名字可能重，邮箱不会），选上，开始私聊。
 * 选 2 人起弹窗变成「新建群组」，群名不填（用大家的名字）
 */
export async function startChatThroughUi(page: Page, emails: string[]) {
  await page.getByRole('button', { name: '新聊天' }).first().click()
  const dialog = page.getByRole('dialog', { name: /^(新聊天|新建群组)$/ })
  for (const email of emails) {
    await dialog.getByLabel('搜索同事').fill(email)
    await dialog.getByRole('button', { name: new RegExp(email.replace(/[.+]/g, '\\$&')) }).click()
  }
  await dialog.getByRole('button', { name: emails.length > 1 ? '建群' : '开始私聊', exact: true }).click()
  await expect(dialog).toBeHidden()
}

/**
 * 会话头部的 ⋯：点开后选一项，选完菜单关掉。电脑上是下拉菜单；手机上群和频道的 ⋯ 打开整页资料，
 * 操作是「更多操作」「退出和删除」两组按钮（别的会话还是底部升起的列表）
 */
export async function pickFromMoreMenu(page: Page, name: string) {
  await page.locator('.convo-head').getByRole('button', { name: '更多操作' }).click()
  const item = page.getByRole('menuitem', { name }).or(page.getByRole('menuitemradio', { name })).or(
    page.getByRole('dialog', { name: '更多操作' }).getByRole('button', { name }),
  ).or(page.getByRole('group', { name: /^(更多操作|退出和删除)$/ }).getByRole('button', { name, exact: true }))
  await item.click()
  await expect(page.getByRole('menu')).toBeHidden()
}

/** 点输入框的「添加文件」选文件。有在线编辑器时先出菜单（里面能新建文件，ADR-0041），没有时直接选。先等着 filechooser 再调 */
export async function openFilePicker(page: Page) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '添加文件' }).click()
  await Promise.race([chooser, page.getByRole('menuitem', { name: '上传文件' }).click().catch(() => undefined)])
}
