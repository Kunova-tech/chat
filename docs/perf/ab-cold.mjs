// 新旧两版交替测冷启动（同一个后端）：列表出来 10 行、聊天里的消息出来、200 行全画完、头 3 秒里最长的一次卡顿。
// 新版的生产构建在 5190、旧版在 5192（vite preview --outDir 另一个文件夹），账号和数据由 seed.mjs 造（accounts.json 在当前目录）。
// 用法：RATE=4 N=10 node ab-cold.mjs（RATE 是 CPU 降速倍数，1 是不降速）
import { readFileSync, writeFileSync } from 'node:fs'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const RATE = Number(process.env.RATE ?? 1)
const N = Number(process.env.N ?? 10)
const bases = { new: 'http://localhost:5190', old: 'http://localhost:5192' }
const b = await chromium.launch({ channel: 'msedge' })
const ctx = {}
for (const [k, base] of Object.entries(bases)) {
  const c = await b.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const w = await c.newPage()
  await H.signInThroughUi(w, A.me.email, H.PASSWORD)
  await w.goto(`/chat/c/${A.others[104]}`)
  await w.locator('.convo-item').nth(9).waitFor()
  await w.waitForTimeout(2000)
  await w.close()
  ctx[k] = c
}
const out = { new: [], old: [] }
for (let i = 0; i < N; i++) {
  for (const k of i % 2 ? ['old', 'new'] : ['new', 'old']) {
    const p = await ctx[k].newPage()
    if (RATE > 1) await (await ctx[k].newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: RATE })
    await p.addInitScript(() => {
      const m = (window.__m = { long: 0 })
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.startTime < 3000) m.long = Math.max(m.long, e.duration) }).observe({ type: 'longtask', buffered: true })
      const t = setInterval(() => {
        const n = document.querySelectorAll('.convo-item').length
        if (!m.list && n >= 10) m.list = performance.now()
        if (!m.msgs && document.querySelector('.msg-scroll .msg')) m.msgs = performance.now()
        if (!m.all && n >= 200) m.all = performance.now()
        if (m.list && m.msgs && m.all) clearInterval(t)
      }, 4)
    })
    await p.goto(`/chat/c/${A.others[104]}`)
    await p.waitForFunction(() => window.__m.list && window.__m.msgs && window.__m.all, null, { timeout: 30000 })
    await p.waitForTimeout(300)
    out[k].push(await p.evaluate(() => window.__m))
    await p.close()
  }
}
const q = (xs, f) => { const s = xs.map(f).sort((a, b) => a - b); return { p50: Math.round(s[Math.floor(s.length / 2)]), p95: Math.round(s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)]) } }
const sum = {}
for (const k of ['old', 'new']) sum[k] = { list: q(out[k], (m) => m.list), msgs: q(out[k], (m) => m.msgs), all200: q(out[k], (m) => m.all), longestTask: q(out[k], (m) => m.long) }
// 同一轮新旧紧挨着开，按成对的差看：电脑忙闲变化对两边一样
const diff = out.new.map((m, i) => m.list - out.old[i].list)
sum.paired = { newMinusOld: q(diff, (d) => d), newFaster: `${diff.filter((d) => d < 0).length}/${diff.length}` }
console.log(JSON.stringify(sum))
writeFileSync(`ab-cold-rate${RATE}.json`, JSON.stringify({ sum, out }, null, 1))
await b.close()
