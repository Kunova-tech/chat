// 本地缓存前后：新旧两版交替（同一个后端）。冷启动列表出来的时间；刷新后点开一个之前看过的会话，消息出来的时间。
// LATENCY：给每个 /api/ 请求加多少毫秒（模拟手机网络、离服务器远）；RATE：CPU 降速倍数。
// 新版在 5190、旧版在 5192；账号和数据由 seed.mjs 造（accounts.json 在当前目录）。用法同 ab-cold.mjs
import { readFileSync, writeFileSync } from 'node:fs'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const RATE = Number(process.env.RATE ?? 1)
const LATENCY = Number(process.env.LATENCY ?? 0)
const N = Number(process.env.N ?? 8)
const bases = { new: 'http://localhost:5190', old: 'http://localhost:5192' }
const groupName = (g) => `基线群 ${g + 1}`
const groupLastTag = (g) => `#${g * 7 + 4}`
const OPEN = [10, 11, 12, 13]
const b = await chromium.launch({ channel: 'msedge' })
const ctx = {}
for (const [k, base] of Object.entries(bases)) {
  const c = await b.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const w = await c.newPage()
  await H.signInThroughUi(w, A.me.email, H.PASSWORD)
  await w.goto(`/chat/c/${A.others[104]}`)
  await w.locator('.convo-item').nth(9).waitFor()
  // 先看过几个会话（新版会存到本机）
  for (const g of OPEN) {
    const row = w.locator('.convo-item').filter({ has: w.locator(`.convo-name[title="${groupName(g)}"]`) })
    await row.scrollIntoViewIfNeeded()
    await row.click()
    await w.locator('.msg-scroll .msg', { hasText: groupLastTag(g) }).first().waitFor()
  }
  await w.goto(`/chat/c/${A.others[104]}`)
  await w.locator('.msg-scroll .msg').first().waitFor()
  await w.waitForTimeout(2500)
  await w.close()
  ctx[k] = c
}
const out = { new: [], old: [] }
for (let i = 0; i < N; i++) {
  for (const k of i % 2 ? ['old', 'new'] : ['new', 'old']) {
    const p = await ctx[k].newPage()
    if (RATE > 1) await (await ctx[k].newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: RATE })
    if (LATENCY) await p.route('**/api/**', async (route) => { await new Promise((r) => setTimeout(r, LATENCY)); await route.fallback() })
    await p.addInitScript(() => {
      const m = (window.__m = {})
      const t = setInterval(() => {
        if (!m.list && document.querySelectorAll('.convo-item').length >= 10) m.list = performance.now()
        if (!m.msgs && document.querySelector('.msg-scroll .msg')) m.msgs = performance.now()
        if (m.list && m.msgs) clearInterval(t)
      }, 4)
    })
    await p.goto(`/chat/c/${A.others[104]}`)
    await p.waitForFunction(() => window.__m.list && window.__m.msgs, null, { timeout: 30000 })
    const m = await p.evaluate(() => window.__m)
    // 刷新后点开一个之前看过的会话（不是刚打开的那个）
    const g = OPEN[i % OPEN.length]
    const row = p.locator('.convo-item').filter({ has: p.locator(`.convo-name[title="${groupName(g)}"]`) })
    await row.scrollIntoViewIfNeeded()
    await p.evaluate(([tag]) => {
      window.__open = new Promise((res) => {
        const t0 = performance.now()
        window.__t0 = t0
        const id = setInterval(() => {
          if ([...document.querySelectorAll('.msg-scroll .msg')].some((e) => e.textContent.includes(tag))) { clearInterval(id); res(performance.now() - t0) }
        }, 2)
      })
    }, [groupLastTag(g)])
    await row.click()
    m.openSeen = await p.evaluate(() => window.__open)
    out[k].push(m)
    await p.waitForTimeout(1200)
    await p.close()
  }
}
const q = (xs, f) => { const s = xs.map(f).sort((a, b) => a - b); return { p50: Math.round(s[Math.floor(s.length / 2)]), p95: Math.round(s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)]) } }
const sum = {}
for (const k of ['old', 'new']) sum[k] = { list: q(out[k], (m) => m.list), msgs: q(out[k], (m) => m.msgs), openSeenAfterReload: q(out[k], (m) => m.openSeen) }
console.log(`RATE=${RATE} LATENCY=${LATENCY}`, JSON.stringify(sum))
writeFileSync(`ab-cache-rate${RATE}-lat${LATENCY}.json`, JSON.stringify({ sum, out }, null, 1))
await b.close()
