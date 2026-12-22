// 慢机档：同一个图片群，已加载 250 多条，原样 / 图片不画 / 纯文字会话，各滚一样的距离比掉帧
import { readFileSync, writeFileSync } from 'node:fs'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const b = await chromium.launch({ channel: 'msedge', headless: true })
const ctx = await b.newContext({ baseURL: 'http://localhost:5190', viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const p = await ctx.newPage(); await H.signInThroughUi(p, A.me.email, H.PASSWORD)
await p.goto(`/chat/c/${A.mediaChat}`); await p.locator('.attachment-image').first().waitFor()
const cdp = await ctx.newCDPSession(p)
const run = (step, probe = false) => p.evaluate(async ({ step, probe }) => {
  const sc = document.querySelector('.msg-scroll'); sc.scrollTop = 1500; await new Promise((r) => setTimeout(r, 400))
  const d = []; let last = performance.now()
  for (let i = 0; i < 220; i++) { if (probe && i % 15 === 0) { const r = sc.getBoundingClientRect(); [...sc.querySelectorAll('.attachment-image img')].some((x) => x.getBoundingClientRect().bottom < r.top - 1e9) } sc.scrollTop += step; const n = await new Promise(requestAnimationFrame); d.push(n - last); last = n }
  d.shift(); d.sort((a, b) => a - b); return { msgs: sc.querySelectorAll('.msg').length, p50: +d[110].toFixed(1), p95: +d[208].toFixed(1), dropped: +(100 * d.filter((x) => x > 25).length / d.length).toFixed(1) }
}, { step, probe })

const res = []
for (const target of [100, 300, 550, 862]) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  for (let i = 0; i < 25 && (await p.locator('.msg-scroll .msg').count()) < target; i++) { await p.evaluate(() => { document.querySelector('.msg-scroll').scrollTop = 0 }); await p.waitForTimeout(500) }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await run(60)
  for (let k = 0; k < 3; k++) for (const probe of [false, true]) { const x = { probe, ...(await run(60, probe)) }; res.push(x); console.log(JSON.stringify(x)) }
}
writeFileSync('scrollcount.json', JSON.stringify(res, null, 1)); await b.close(); process.exit(0)
