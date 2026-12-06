// 本地开发用：准备两个测试账号（陈晨、王芳），并把他们放进同一个团队。
// 只能对本机的开发环境用（后端 + Mailpit 都在跑），用户没要求时不要跑。可以重复执行：
// - 账号已经有了：用邮箱登录，找到团队，什么都不改。
// - 全新的数据库：admin@chat.test（密码在 backend/data/dev-admin.properties）用「添加员工」建陈晨，
//   王芳走「申请 -> admin@chat.test 批准」；两人都从邮件里的设置密码链接设成下面 ACCOUNTS 里的密码，
//   之后用邮箱和密码登录；再由 admin@chat.test 建「测试团队」，陈晨当负责人、王芳是成员。
//
//   node deploy/dev/seed-accounts.mjs
//
// 账号只在本地开发数据库里，密码不是真密码，不要用在别处。脚本不打印任何密码。

import { readFileSync } from 'node:fs'

const API = process.env.API ?? 'http://localhost:8080'
const MAILPIT = process.env.MAILPIT ?? 'http://localhost:8025'
const PUBLIC_URL = process.env.PUBLIC_URL ?? 'http://localhost:5173'
const TEAM = '测试团队'
const DEV_ADMIN = 'admin@chat.test'
const DEV_ADMIN_FILE = new URL('../../backend/data/dev-admin.properties', import.meta.url)

export const ACCOUNTS = [
  { email: 'a@example.test', password: 'chat-test-a-2026', displayName: '陈晨' }, // 团队管理员
  { email: 'b@example.test', password: 'chat-test-b-2026', displayName: '王芳' }, // 团队成员
]

/** 一个带 Cookie 的小客户端，相当于一台设备 */
function device() {
  const jar = new Map()
  async function call(method, path, body) {
    if (method !== 'GET' && !jar.has('XSRF-TOKEN')) await call('GET', '/api/auth/csrf')
    const headers = { 'Content-Type': 'application/json' }
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    if (method !== 'GET' && jar.has('XSRF-TOKEN')) headers['X-XSRF-TOKEN'] = decodeURIComponent(jar.get('XSRF-TOKEN'))
    const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(';')
      const i = pair.indexOf('=')
      jar.set(pair.slice(0, i), pair.slice(i + 1))
    }
    const text = await res.text()
    return { status: res.status, json: text ? JSON.parse(text) : null }
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b),
  }
}

/** 接口必须成功，不然带上说明停下（错误信息里只有状态码和错误码，没有密码） */
function ok(res, what) {
  if (res.status >= 200 && res.status < 300) return res.json
  throw new Error(`${what}失败：${res.status} ${JSON.stringify(res.json)}`)
}

/** admin@chat.test 的密码：后端第一次启动时生成。只在内存里用 */
function devAdminPassword() {
  let text
  try {
    text = readFileSync(DEV_ADMIN_FILE, 'utf8')
  } catch {
    throw new Error('找不到 backend/data/dev-admin.properties：先启动后端（第一次启动时会生成开发管理员的密码）')
  }
  const line = text.split(/\r?\n/).find((l) => l.trim().startsWith('password='))
  const password = line?.slice(line.indexOf('=') + 1).trim()
  if (!password) throw new Error('backend/data/dev-admin.properties 里没有 password=')
  return password
}

/** 从 Mailpit 里找 since 以后发给这个邮箱的设置密码邮件，取出链接里的 token。最多等 10 秒 */
async function setupTokenFromMail(email, since) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const query = encodeURIComponent(`to:"${email}"`)
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${query}&limit=5`)).json()
    for (const summary of list.messages ?? []) {
      if (new Date(summary.Created).getTime() < since - 5_000) continue
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${summary.ID}`)).json()
      const token = /\/set-password\?token=(\S+)/.exec(msg.Text)?.[1]
      if (token) return token
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`10 秒内 Mailpit 里没有发给 ${email} 的设置密码邮件（被限流的话清 Redis 的 chat:limit:mail:*）`)
}

/** 用邮箱和密码登录已经有的账号。登不上（没这个账号或密码不对）返回 null */
async function signIn(account) {
  const d = device()
  const res = await d.post('/api/auth/login', { email: account.email, password: account.password })
  if (res.status === 200) return d
  if (res.status !== 401 && res.status !== 429) ok(res, `登录 ${account.displayName} `)
  return null
}

/** 用邮件里的链接设成 ACCOUNTS 里的密码（设好就登录了）；没同意过隐私说明的顺便同意（不然网页先停在同意页） */
async function setOwnPassword(account, since) {
  const token = await setupTokenFromMail(account.email, since)
  const d = device()
  ok(await d.post('/api/auth/password/set', { token, password: account.password }), `给 ${account.displayName} 设密码`)
  const me = ok(await d.get('/api/me'), '读取账号')
  if (!me.policyAccepted) {
    const policy = ok(await d.get('/api/privacy/policy'), '读取隐私说明版本')
    ok(await d.post('/api/me/consents', { policyVersion: policy.version }), `${account.displayName} 同意隐私说明`)
  }
  return d
}

/** 全新数据库：admin@chat.test 直接添加员工陈晨 */
async function createAdminAccount(account) {
  const boss = device()
  ok(await boss.post('/api/auth/login', { email: DEV_ADMIN, password: devAdminPassword() }), '以 admin@chat.test 登录')
  const since = Date.now()
  ok(
    await boss.post('/api/admin/employees', { displayName: account.displayName, email: account.email, locale: 'zh-CN' }),
    `添加员工 ${account.displayName} `,
  )
  return setOwnPassword(account, since)
}

/** 全新数据库：王芳申请加入，由 admin@chat.test 批准 */
async function applyAndApprove(account) {
  const boss = device()
  ok(await boss.post('/api/auth/login', { email: DEV_ADMIN, password: devAdminPassword() }), '以 admin@chat.test 登录')
  const applicant = device()
  const policy = ok(await applicant.get('/api/privacy/policy'), '读取隐私说明版本')
  ok(
    await applicant.post('/api/applications', {
      displayName: account.displayName,
      email: account.email,
      locale: 'zh-CN',
      policyVersion: policy.version,
    }),
    `${account.displayName} 提交申请`,
  )
  const applications = ok(await boss.get('/api/admin/applications'), '读取申请列表')
  const application = applications.find((a) => a.email === account.email)
  if (!application) throw new Error(`申请列表里没有 ${account.email}：这个邮箱可能已经有账号了`)
  const since = Date.now()
  ok(
    await boss.post(`/api/admin/applications/${application.id}/approve`),
    `批准 ${account.displayName} `,
  )
  return setOwnPassword(account, since)
}

const [adminAccount, memberAccount] = ACCOUNTS
const admin = (await signIn(adminAccount)) ?? (await createAdminAccount(adminAccount))
const member = (await signIn(memberAccount)) ?? (await applyAndApprove(memberAccount))

// 团队只有公司管理员能建、能加人：用 admin@chat.test。陈晨当负责人，王芳是成员
const boss = device()
ok(await boss.post('/api/auth/login', { email: DEV_ADMIN, password: devAdminPassword() }), '以 admin@chat.test 登录')
const teams = ok(await boss.get('/api/admin/teams'), '读取团队')
if (!teams.some((t) => t.name === TEAM)) {
  const adminId = ok(await admin.get('/api/me'), '读取账号').id
  const memberId = ok(await member.get('/api/me'), '读取账号').id
  ok(await boss.post('/api/teams', { name: TEAM, memberIds: [adminId, memberId], leaderIds: [adminId] }), `建「${TEAM}」`)
}

console.log(`完成：${ACCOUNTS.length} 个测试账号已就绪，都在「${TEAM}」里。`)
console.log(`账号和密码见 deploy/dev/seed-accounts.mjs 顶部（用邮箱登录）。打开 ${PUBLIC_URL} 登录。`)
