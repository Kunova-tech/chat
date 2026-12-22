// 桌面版反复使用，看内存涨不涨。先每轮做同样的事、不来新消息（涨就是漏），再每轮来 100 条新消息
// 用法：node soak.mjs <安静轮数> <来消息轮数>（桌面开发版已开着，--remote-debugging-port=9223）
import { readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const [QUIET, BUSY] = [Number(process.argv[2] ?? 12), Number(process.argv[3] ?? 10)]
const b = await chromium.connectOverCDP('http://127.0.0.1:9223')
const p = b.contexts().flatMap((c) => c.pages()).find((x) => x.url().startsWith('http://localhost:5190'))
p.setDefaultTimeout(15000)
const errors = []; p.on('pageerror', (e) => errors.push(e.message))
const cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable')
const me = await H.apiDevice(); await me.login(A.me.email, H.PASSWORD)
await me.put('/api/me/presence', { status: 'dnd' }) // 测试时不弹通知
const senders = []; for (const u of A.people) { const d = await H.apiDevice(); await d.login(u.email, H.PASSWORD); senders.push(d) }
// others 前 4 个是私聊，后面是「基线群 1…」；群 g 的成员是 people[g%6]、people[(g+1)%6]
const GROUPS = [180, 181, 182, 183, 184, 185, 186, 187, 188, 189]
const cid = (g) => A.others[4 + g - 1]
const go = async (path) => { await p.evaluate((x) => { history.pushState({}, '', x); dispatchEvent(new PopStateEvent('popstate')) }, path) }
const chat = async (id, name) => { await go(`/chat/c/${id}`); await p.locator('h1.convo-title', { hasText: name }).waitFor(); await p.waitForTimeout(250) }
const rows = []
async function mem(name) {
  await chat(cid(190), '基线群 190'); await p.waitForTimeout(500)
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage')
  const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]))
  const ps = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | ? { $_.ExecutablePath -like '*harbor-chat-performance*' } | select ProcessId,PrivatePageCount,CommandLine) | ConvertTo-Json`]).toString())
  const kind = (c) => /--type=([\w-]+)/.exec(c ?? '')?.[1] ?? 'main'
  const mb = (t) => Math.round(ps.filter((x) => kind(x.CommandLine) === t).reduce((s, x) => s + Number(x.PrivatePageCount), 0) / 1048576)
  const r = { name, heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(2), nodes: m.Nodes, docs: m.Documents, listeners: m.JSEventListeners, renderer: mb('renderer'), gpu: mb('gpu-process'), main: mb('main'), total: Math.round(ps.reduce((s, x) => s + Number(x.PrivatePageCount), 0) / 1048576) }
  rows.push(r); console.log(JSON.stringify(r)); writeFileSync('soak.json', JSON.stringify({ rows, errors }, null, 1))
}
async function cycle() {
  for (const g of GROUPS) await chat(cid(g), `基线群 ${g}`)
  await p.getByRole('button', { name: '插入表情' }).click(); await p.waitForTimeout(300); await p.keyboard.press('Escape')
  if (!(await p.locator('.details-panel').count())) await p.getByRole('button', { name: '详情面板' }).click()
  await p.waitForTimeout(300); await p.locator('.details-panel').getByRole('button', { name: '收起详情' }).first().click()
  await chat(A.mediaChat, '基线 图片群'); await p.waitForTimeout(500)
  await p.locator('.attachment-image').last().click(); await p.locator('dialog[open]').first().waitFor()
  for (let i = 0; i < 5; i++) { await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(250) }
  await p.keyboard.press('Escape'); await p.waitForTimeout(300)
  for (const x of ['/calendar', '/activity', '/files']) { await go(x); await p.waitForTimeout(500) }
}
await mem('开始')
for (let i = 1; i <= QUIET; i++) { await cycle(); await mem(`安静 ${i}`) }
for (let i = 1; i <= BUSY; i++) {
  const work = cycle()
  await Promise.all(GROUPS.slice(0, 5).map(async (g) => { for (let k = 0; k < 20; k++) await senders[(g - 1) % 6].post(`/api/conversations/${cid(g)}/messages`, { clientMsgId: randomUUID(), body: `收到，我下午看一下 ${i}-${k}` }) }))
  await work; await mem(`来消息 ${i}`)
}
await p.waitForTimeout(45000); await mem('闲置 45 秒后')
await me.put('/api/me/presence', { status: 'auto' })
console.log('page errors', errors.length, errors.slice(0, 3)); process.exit(0)
