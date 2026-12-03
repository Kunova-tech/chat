// 本地开发用：创建两个已验证的测试账号，并把他们放进同一个团队。
// 只能对本机的开发环境用（后端 + Mailpit 都在跑）。可以重复执行，已存在的账号会直接登录。
//
//   node deploy/dev/seed-accounts.mjs
//
// 账号只在本地开发数据库里，密码不是真密码，不要用在别处。

const API = process.env.API ?? 'http://localhost:8080'
const MAILPIT = process.env.MAILPIT ?? 'http://localhost:8025'
const PUBLIC_URL = process.env.PUBLIC_URL ?? 'http://localhost:5173'
const TEAM = '测试团队'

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
    if (method !== 'GET' && jar.has('XSRF-TOKEN')) headers['X-XSRF-TOKEN'] = jar.get('XSRF-TOKEN')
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

async function latestToken(email) {
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=1`)).json()
    const id = list.messages?.[0]?.ID
    if (id) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()
      const match = /token=([A-Za-z0-9_-]+)/.exec(msg.Text)
      if (match) return match[1]
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`没在 Mailpit 里找到发给 ${email} 的验证邮件`)
}

async function signIn(account) {
  const d = device()
  let res = await d.post('/api/auth/login', { email: account.email, password: account.password })
  if (res.status === 200) return d
  if (res.status === 401) {
    const policy = (await d.get('/api/privacy/policy')).json.version
    const reg = await d.post('/api/auth/register', { ...account, policyVersion: policy, locale: 'zh-CN' })
    if (reg.status !== 202) throw new Error(`注册 ${account.email} 失败：${reg.status} ${JSON.stringify(reg.json)}`)
  }
  if (res.status === 401 || res.status === 403) {
    if (res.status === 403) await d.post('/api/auth/resend-verification', { email: account.email })
    const verified = await d.post('/api/auth/verify-email', { token: await latestToken(account.email) })
    if (verified.status !== 200) throw new Error(`验证 ${account.email} 失败：${verified.status}`)
    return d
  }
  throw new Error(`登录 ${account.email} 失败：${res.status} ${JSON.stringify(res.json)}`)
}

const [admin, member] = await Promise.all(ACCOUNTS.map(signIn))

let team = (await admin.get('/api/teams')).json.find((t) => t.name === TEAM)
if (!team) team = (await admin.post('/api/teams', { name: TEAM })).json

const inMemberTeams = (await member.get('/api/teams')).json.some((t) => t.id === team.id)
if (!inMemberTeams) {
  const invite = (await admin.post(`/api/teams/${team.id}/invites`, { role: 'member', expiresInHours: 1, maxUses: 1 })).json
  const token = invite.url.split('/').pop()
  const joined = await member.post(`/api/invites/${token}/accept`)
  if (joined.status !== 200) throw new Error(`加入团队失败：${joined.status}`)
}

console.log(`完成：${ACCOUNTS.length} 个测试账号已就绪，都在「${TEAM}」里。`)
console.log(`账号和密码见 deploy/dev/seed-accounts.mjs 顶部。打开 ${PUBLIC_URL} 登录。`)
