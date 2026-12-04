// 本地开发用：准备两个测试账号（陈晨、王芳，都在 kunzz 公司），并把他们放进同一个团队。
// 只能对本机的开发环境用（后端 + Mailpit 都在跑）。可以重复执行：
// - 账号已经有了（比如开发库里的老账号，用邮箱登录）：只登录、找到团队，什么都不改。
// - 全新的数据库：admin@dev（密码在 backend/data/dev-admin.properties）在 kunzz 建超级管理员陈晨（chenchen），
//   王芳走申请、由陈晨批准（wangfang），两人从邮件里拿临时密码登录、改成下面 ACCOUNTS 里的密码，再建团队、邀请。
//
//   node deploy/dev/seed-accounts.mjs
//
// 账号只在本地开发数据库里，密码不是真密码，不要用在别处。脚本不打印任何密码。

import { readFileSync } from 'node:fs'

const API = process.env.API ?? 'http://localhost:8080'
const MAILPIT = process.env.MAILPIT ?? 'http://localhost:8025'
const PUBLIC_URL = process.env.PUBLIC_URL ?? 'http://localhost:5173'
const TEAM = '测试团队'
const COMPANY = 'kunzz'
const DEV_ADMIN = 'admin@dev'
const DEV_ADMIN_FILE = new URL('../../backend/data/dev-admin.properties', import.meta.url)

export const ACCOUNTS = [
  { username: 'chenchen', email: 'a@example.test', password: 'chat-test-a-2026', displayName: '陈晨' }, // 团队管理员
  { username: 'wangfang', email: 'b@example.test', password: 'chat-test-b-2026', displayName: '王芳' }, // 团队成员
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

/** admin@dev 的密码：后端第一次启动时生成。只在内存里用 */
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

/** 从 Mailpit 里找 since 以后发给这个邮箱的登录信息邮件，取出用户名和临时密码。最多等 10 秒 */
async function credentialsFromMail(email, since) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const query = encodeURIComponent(`to:"${email}"`)
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${query}&limit=5`)).json()
    for (const summary of list.messages ?? []) {
      if (new Date(summary.Created).getTime() < since - 5_000) continue
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${summary.ID}`)).json()
      const username = /(?:用户名：|Username: )(\S+)/.exec(msg.Text)?.[1]
      const tempPassword = /(?:临时密码：|Temporary password: )(\S+)/.exec(msg.Text)?.[1]
      if (username && tempPassword) return { username, tempPassword }
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`10 秒内 Mailpit 里没有发给 ${email} 的登录信息邮件（被限流的话清 Redis 的 chat:limit:mail:*）`)
}

/**
 * 登录已经有的账号：先用邮箱（开发库里的老账号没有用户名，只能用邮箱登录），
 * 不行再用「用户名@kunzz」（全新数据库里建的账号有用户名，邮箱就不能登录了）。都不行返回 null
 */
async function signIn(account) {
  for (const username of [account.email, `${account.username}@${COMPANY}`]) {
    const d = device()
    const res = await d.post('/api/auth/login', { username, password: account.password })
    if (res.status === 200) return d
    if (res.status !== 401 && res.status !== 429) ok(res, `登录 ${account.displayName} `)
  }
  return null
}

/** 用邮件里的临时密码登录，改成 ACCOUNTS 里的密码；新账号没同意过隐私说明的顺便同意（不然网页先停在同意页） */
async function setOwnPassword(account, since) {
  const { username, tempPassword } = await credentialsFromMail(account.email, since)
  const d = device()
  ok(await d.post('/api/auth/login', { username, password: tempPassword }), `用临时密码登录 ${account.displayName} `)
  ok(await d.post('/api/me/password/initial', { newPassword: account.password }), `给 ${account.displayName} 设密码`)
  const me = ok(await d.get('/api/me'), '读取账号')
  if (!me.policyAccepted) {
    const policy = ok(await d.get('/api/privacy/policy'), '读取隐私说明版本')
    ok(await d.post('/api/me/consents', { policyVersion: policy.version }), `${account.displayName} 同意隐私说明`)
  }
  return d
}

/** 全新数据库：admin@dev 在 kunzz 建超级管理员陈晨 */
async function createSuperadmin(account) {
  const admin = device()
  ok(await admin.post('/api/auth/login', { username: DEV_ADMIN, password: devAdminPassword() }), '以 admin@dev 登录')
  const companies = ok(await admin.get('/api/platform/companies'), '读取公司列表')
  const kunzz = companies.find((c) => c.code === COMPANY)
  if (!kunzz) throw new Error(`没有 ${COMPANY} 公司：检查 Flyway 脚本是不是都跑过了`)
  const since = Date.now()
  ok(
    await admin.post(`/api/platform/companies/${kunzz.id}/superadmins`, {
      displayName: account.displayName,
      email: account.email,
      username: account.username,
      locale: 'zh-CN',
    }),
    `在 ${COMPANY} 建超级管理员 ${account.displayName} `,
  )
  return setOwnPassword(account, since)
}

/** 全新数据库：王芳申请加入 kunzz，由超级管理员批准 */
async function applyAndApprove(account, superadmin) {
  const applicant = device()
  const policy = ok(await applicant.get('/api/privacy/policy'), '读取隐私说明版本')
  ok(
    await applicant.post(`/api/companies/${COMPANY}/applications`, {
      displayName: account.displayName,
      email: account.email,
      locale: 'zh-CN',
      policyVersion: policy.version,
    }),
    `${account.displayName} 申请加入 ${COMPANY} `,
  )
  const applications = ok(await superadmin.get('/api/admin/applications'), '读取申请列表')
  const application = applications.find((a) => a.email === account.email)
  if (!application) throw new Error(`申请列表里没有 ${account.email}：这个邮箱在 ${COMPANY} 可能已经有账号了`)
  const since = Date.now()
  ok(
    await superadmin.post(`/api/admin/applications/${application.id}/approve`, { username: account.username }),
    `批准 ${account.displayName} `,
  )
  return setOwnPassword(account, since)
}

const [adminAccount, memberAccount] = ACCOUNTS
const admin = (await signIn(adminAccount)) ?? (await createSuperadmin(adminAccount))
const member = (await signIn(memberAccount)) ?? (await applyAndApprove(memberAccount, admin))

let team = ok(await admin.get('/api/teams'), '读取团队').find((t) => t.name === TEAM)
if (!team) team = ok(await admin.post('/api/teams', { name: TEAM }), `建「${TEAM}」`)

const inMemberTeams = ok(await member.get('/api/teams'), '读取团队').some((t) => t.id === team.id)
if (!inMemberTeams) {
  const invite = ok(await admin.post(`/api/teams/${team.id}/invites`, { role: 'member', expiresInHours: 1, maxUses: 1 }), '生成邀请')
  const token = invite.url.split('/').pop()
  ok(await member.post(`/api/invites/${token}/accept`), '加入团队')
}

console.log(`完成：${ACCOUNTS.length} 个测试账号已就绪，都在「${TEAM}」里。`)
console.log(`账号和密码见 deploy/dev/seed-accounts.mjs 顶部（老账号用邮箱登录，新建的用 用户名@${COMPANY}）。打开 ${PUBLIC_URL} 登录。`)
