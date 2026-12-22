// 图片多的会话：打开、往上翻到头、滚动、看图器连翻、内存。用法：node media.mjs <pc|slow>
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const profile = process.argv[2] ?? 'pc'
const CPU = profile === 'slow' ? 4 : 1
const b = await chromium.launch({ channel: 'msedge', headless: true })
const ctx = await b.newContext({ baseURL: 'http://localhost:5190', viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const p = await ctx.newPage()
await H.signInThroughUi(p, A.me.email, H.PASSWORD)
await p.goto(`/chat/c/${A.others[104]}`)
await p.locator('.convo-item').nth(9).waitFor()
await p.waitForTimeout(3000)
const cdp = await ctx.newCDPSession(p)
await cdp.send('Performance.enable')
const root = await b.newBrowserCDPSession()
if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU })
const out = { profile, mem: {} }
async function mem(name) {
  await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage')
  const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]))
  const { processInfo } = await root.send('SystemInfo.getProcessInfo')
  const ids = processInfo.filter((x) => x.type === 'renderer' || x.type === 'GPU')
  const ws = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-Process -Id ${ids.map((x) => x.id).join(',')} | select Id,PrivateMemorySize64) | ConvertTo-Json`]).toString())
  const mb = (type) => Math.round(ids.filter((x) => x.type === type).reduce((s, x) => s + (ws.find((w) => w.Id === x.id)?.PrivateMemorySize64 ?? 0), 0) / 1048576)
  out.mem[name] = { heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), nodes: m.Nodes, listeners: m.JSEventListeners, rendererMB: mb('renderer'), gpuMB: mb('GPU') }
  console.log(name, JSON.stringify(out.mem[name]))
}
await mem('打开前')
// 打开：点一下 → 第一屏的缩略图都解码好
await p.evaluate(() => { document.addEventListener('pointerdown', (e) => { window.__t = e.timeStamp }, true) })
const row = p.locator('.convo-item').filter({ has: p.locator('.convo-name[title="基线 图片群"]') }).first()
await row.scrollIntoViewIfNeeded(); await row.click()
out.open = await p.evaluate(async () => {
  const visible = () => { const sc = document.querySelector('.msg-scroll'); if (!sc || !document.querySelector('h1.convo-title')?.textContent.includes('图片群')) return null
    const r = sc.getBoundingClientRect()
    return [...sc.querySelectorAll('.attachment-image img')].filter((i) => { const q = i.getBoundingClientRect(); return q.bottom > r.top && q.top < r.bottom }) }
  let msgs = 0
  for (;;) {
    await new Promise(requestAnimationFrame)
    const v = visible(); if (!v || !v.length) continue
    msgs ||= performance.now() - window.__t
    if (v.every((i) => i.complete && i.naturalWidth)) return { messagesMs: Math.round(msgs), imagesMs: Math.round(performance.now() - window.__t) }
  }
})
console.log('open', JSON.stringify(out.open))
await p.waitForTimeout(1500); await mem('打开后')
// 滚动：每帧 60px 一直往上，翻到头（途中加载历史），量帧
const scroll = (dir, secs) => p.evaluate(async ({ dir, secs }) => {
  const sc = document.querySelector('.msg-scroll'); const d = []; let blank = 0; let last = performance.now(); const end = last + secs * 1000
  const long = []; const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration))); po.observe({ type: 'longtask' })
  while (last < end) {
    const now = await new Promise(requestAnimationFrame); d.push(now - last); last = now
    if (d.length % 15 === 0) { const r = sc.getBoundingClientRect(); if ([...sc.querySelectorAll('.attachment-image img')].some((i) => { const q = i.getBoundingClientRect(); return q.bottom > r.top && q.top < r.bottom && !i.complete })) blank++ }
    sc.scrollTop += dir * 60
    if (dir < 0 && sc.scrollTop <= 0 && !document.querySelector('.msg-loading-older')) break
    if (dir > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) break
  }
  po.disconnect(); d.shift(); d.sort((a, b) => a - b); const q = (x) => +d[Math.floor(d.length * x)].toFixed(1)
  return { frames: d.length, p50: q(0.5), p95: q(0.95), worst: Math.round(d.at(-1)), droppedPct: +(100 * d.filter((x) => x > 25).length / d.length).toFixed(1),
    longTasks: long.length, longest: Math.round(Math.max(0, ...long)), checks: Math.floor(d.length / 15), checksWithUnloaded: blank, msgs: sc.querySelectorAll('.msg').length }
}, { dir, secs })
out.scrollUp = await scroll(-1, 45); console.log('up', JSON.stringify(out.scrollUp))
await mem('翻到头')
out.scrollDown = await scroll(1, 25); console.log('down', JSON.stringify(out.scrollDown))
await mem('滚回底部')
// 看图器：从最后一张大图往前连翻 40 张
await p.locator('.attachment-image').last().click()
await p.locator('dialog[open]').waitFor()
out.viewer = []
for (let i = 0; i < 39; i++) {
  await p.waitForTimeout(150)
  const before = await p.evaluate(() => { const d = [...document.querySelectorAll('dialog[open]')].at(-1); window.__s = [...d.querySelectorAll('img')].map((x) => x.src).join(); return performance.now() })
  await p.keyboard.press('ArrowLeft')
  out.viewer.push(await p.evaluate(async (t) => { for (;;) { await new Promise(requestAnimationFrame); const d = [...document.querySelectorAll('dialog[open]')].at(-1); const im = [...d.querySelectorAll('img')]
    if (im.map((x) => x.src).join() !== window.__s && im.some((x) => x.complete && x.naturalWidth > 600)) return Math.round(performance.now() - t); if (performance.now() - t > 8000) return -1 } }, before))
}
const v = [...out.viewer].sort((a, b) => a - b); console.log('viewer', JSON.stringify({ p50: v[19], p95: v[36], max: v.at(-1), fail: v.filter((x) => x < 0).length }))
await mem('看图器连翻后')
await p.keyboard.press('Escape'); await p.waitForTimeout(1000)
await p.locator('.convo-item').filter({ has: p.locator('.convo-name[title="基线群 105"]') }).first().click()
await p.waitForTimeout(4000); await mem('换到别的会话')
writeFileSync(`media-${profile}.json`, JSON.stringify(out, null, 2))
await b.close(); process.exit(0)
