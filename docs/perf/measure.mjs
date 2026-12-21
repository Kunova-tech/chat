// 性能基线：生产构建（vite preview :5190 → 后端 :8093，库 chat_perf），系统 Edge，无头
// 用法：node measure.mjs <profile: pc|slow> [节名,节名…]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)
const DIR = 'C:/Users/User/AppData/Local/Temp/claude/s/304637151769/scratchpad'
const BASE = process.env.PAGE ?? 'http://localhost:5190'
const A = JSON.parse(readFileSync(`${DIR}/accounts.json`, 'utf8'))
const profile = process.argv[2] ?? 'pc'
const only = process.argv[3]?.split(',')
const CPU = profile.startsWith('slow') ? 4 : 1
const N = Number(process.env.N ?? 100)

const TEXTS = ['好的', '收到，我下午看一下', '这个方案我觉得可以，但是第三部分的预算还要再和财务确认一下，尤其是外包那块。',
  '明天上午十点开会，记得带上上周的数据报表和客户反馈的汇总。', '👍',
  '我刚把文件发到群里了，你们有空看看有没有问题，有问题直接在文档里评论就行，我晚上统一改。周五之前要给到客户那边，时间比较紧，辛苦大家了。',
  'OK', '那就这么定了']
const groupName = (g) => `基线群 ${g + 1}`
const groupLastTag = (g) => `#${g * 7 + 4}`

// ---------- 页面里的计时工具 ----------
const INIT = () => {
  const P = (window.__perf = {
    t0: 0,
    typing: [],
    // 下一帧画完之后（rAF 之后的第一个任务）
    painted: () => new Promise((r) => requestAnimationFrame(() => {
      const ch = new MessageChannel()
      ch.port1.onmessage = () => r(performance.now())
      ch.port2.postMessage(0)
    })),
    waitFor: (fn, timeout = 20000) => new Promise((res, rej) => {
      let done = false
      const check = () => {
        if (done) return
        let ok = false
        try { ok = fn() } catch { ok = false }
        if (ok) { done = true; obs.disconnect(); clearTimeout(to); P.painted().then(res) }
      }
      const obs = new MutationObserver(check)
      const to = setTimeout(() => { done = true; obs.disconnect(); rej(new Error('timeout')) }, timeout)
      obs.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
      check()
    }),
  })
  addEventListener('pointerdown', (e) => { P.t0 = e.timeStamp }, true)
  addEventListener('keydown', (e) => { P.t0 = e.timeStamp; P.keyT = e.timeStamp }, true)
  addEventListener('input', () => {
    if (!P.recordTyping) return
    const t = P.keyT
    P.painted().then((now) => P.typing.push(now - t))
  }, true)
  // 冷启动：会话列表出来 10 行的时间（从导航开始算）
  P.listReady = new Promise((res) => {
    const start = () => P.waitFor(() => document.querySelectorAll('.convo-item').length >= 10, 60000).then(res, () => res(-1))
    if (document.documentElement) start()
    else document.addEventListener('DOMContentLoaded', start)
  })
}

// ---------- 统计 ----------
function stats(xs) {
  const ok = xs.filter((x) => typeof x === 'number' && x >= 0).sort((a, b) => a - b)
  const fail = xs.length - ok.length
  const q = (p) => (ok.length ? ok[Math.min(ok.length - 1, Math.ceil(p * ok.length) - 1)] : null)
  const r = (x) => (x === null ? null : Math.round(x * 10) / 10)
  return { n: ok.length, fail, p50: r(q(0.5)), p95: r(q(0.95)), max: r(ok.at(-1) ?? null), min: r(ok[0] ?? null) }
}
const results = existsSync(`${DIR}/results-${profile}.json`) ? JSON.parse(readFileSync(`${DIR}/results-${profile}.json`, 'utf8')) : {}
function save(key, value) {
  results[key] = value
  writeFileSync(`${DIR}/results-${profile}.json`, JSON.stringify(results, null, 2))
  console.log(key, JSON.stringify(value))
}
const want = (name) => !only || only.includes(name)

// ---------- 浏览器 ----------
const browser = await chromium.launch({ channel: 'msedge', headless: true })
async function newContext(storageState) {
  const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 }, locale: 'zh-CN', storageState })
  await context.addInitScript(INIT)
  return context
}
async function newPage(context) {
  const page = await context.newPage()
  if (CPU > 1) {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU })
  }
  return page
}

// 登录一次，存下 Cookie
const loginCtx = await newContext()
const loginPage = await loginCtx.newPage()
await H.signInThroughUi(loginPage, A.me.email, H.PASSWORD)
const state = await loginCtx.storageState()
await loginCtx.close()

const ctx = await newContext(state)
let page = await newPage(ctx)

// 先停在一个不参与测量的群（/chat 会跳回上次打开的会话）
async function openChat(p) {
  await p.goto(`/chat/c/${A.others[104]}`)
  await p.locator('.convo-item').nth(9).waitFor({ timeout: 30000 })
}
const row = (p, name) => p.locator('.convo-item').filter({ has: p.locator(`.convo-name[title="${name}"]`) }).first()

async function armSwitch(p, name, tag) {
  await p.evaluate(({ name, tag }) => {
    const re = new RegExp(`${tag}(?!\\d)`)
    window.__p = window.__perf.waitFor(() => {
      const h = document.querySelector('h1.convo-title')
      if (!h || !h.textContent.includes(name)) return false
      const msgs = document.querySelectorAll('.msg-scroll .msg')
      for (let i = msgs.length - 1; i >= Math.max(0, msgs.length - 8); i--) if (re.test(msgs[i].textContent)) return true
      return false
    })
  }, { name, tag })
}
const settle = async (p) => p.evaluate(() => window.__p.then((t) => t - window.__perf.t0, () => -1))

async function clickSwitch(p, name, tag) {
  const r = row(p, name)
  await r.scrollIntoViewIfNeeded()
  await armSwitch(p, name, tag)
  await r.click()
  return settle(p)
}

/** 往上翻，直到消息数 ≥ max 或到头；返回每一页从触发到画出来的时间 */
async function loadUpTo(p, max) {
  const times = []
  for (;;) {
    const info = await p.evaluate(() => ({
      n: document.querySelectorAll('.msg-scroll .msg').length,
      more: !!document.querySelector('.msg-loading-older'),
    }))
    if (info.n >= max || !info.more) return { times, n: info.n }
    const t = await p.evaluate(async (before) => {
      const sc = document.querySelector('.msg-scroll')
      const first = document.querySelector('.msg-scroll .msg .msg-body')
      const wait = window.__perf.waitFor(() => document.querySelectorAll('.msg-scroll .msg').length > before, 20000)
      const t0 = performance.now()
      sc.scrollTop = 0
      // 锚点：原来最上面那条在视口里的位置，加载前后比一比（理想是不动）
      const topBefore = first.getBoundingClientRect().top - sc.getBoundingClientRect().top
      const t1 = await wait.catch(() => -1)
      if (t1 < 0) return { ms: -1 }
      await window.__perf.painted()
      const after = first.getBoundingClientRect().top - sc.getBoundingClientRect().top
      return { ms: t1 - t0, anchorTop: after - topBefore }
    }, info.n)
    times.push(t)
  }
}

async function frameTest(p, seconds) {
  return p.evaluate(async (seconds) => {
    const sc = document.querySelector('.msg-scroll')
    const lo = 400
    const hi = sc.scrollHeight - sc.clientHeight
    let dir = -1
    const deltas = []
    let last = performance.now()
    const end = last + seconds * 1000
    await new Promise((res) => {
      const step = (now) => {
        deltas.push(now - last)
        last = now
        const next = sc.scrollTop + dir * 40
        if (next < lo) dir = 1
        if (next > hi) dir = -1
        sc.scrollTop = next
        if (now < end) requestAnimationFrame(step)
        else res()
      }
      requestAnimationFrame(step)
    })
    deltas.shift()
    deltas.sort((a, b) => a - b)
    const over = deltas.filter((d) => d > 16.7 * 1.5).length
    return {
      frames: deltas.length,
      medianFrameMs: Math.round(deltas[Math.floor(deltas.length / 2)] * 10) / 10,
      p95FrameMs: Math.round(deltas[Math.floor(deltas.length * 0.95)] * 10) / 10,
      worstFrameMs: Math.round(deltas.at(-1)),
      droppedPct: Math.round((over / deltas.length) * 1000) / 10,
    }
  }, seconds)
}

async function dom(p) {
  return p.evaluate(() => ({
    domNodes: document.getElementsByTagName('*').length,
    msgRows: document.querySelectorAll('.msg-scroll .msg').length,
    heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
  }))
}

// ============ 1. 冷启动 ============
if (want('cold')) {
  // 有缓存：同一个浏览器配置（HTTP 缓存、service worker 都在），先暖一次
  const warm = await newPage(ctx)
  await warm.goto('/chat')
  await warm.locator('.convo-item').nth(9).waitFor({ timeout: 30000 })
  await warm.waitForTimeout(3000)
  await warm.close()
  const cached = []
  const reqs = []
  for (let i = 0; i < 20; i++) {
    const p = await newPage(ctx)
    let api = 0
    p.on('request', (r) => { if (r.url().includes('/api/')) api++ })
    await p.goto('/chat')
    cached.push(await p.evaluate(() => window.__perf.listReady))
    await p.waitForTimeout(1500)
    reqs.push(api)
    await p.close()
  }
  save('cold.cached.listReadyMs', stats(cached))
  save('cold.cached.apiRequestsIn1.5s', stats(reqs))
  // 没缓存：全新浏览器配置（只带登录 Cookie）
  const fresh = []
  let bytes = 0
  for (let i = 0; i < 10; i++) {
    const c = await newContext(state)
    const p = await newPage(c)
    await p.goto('/chat')
    fresh.push(await p.evaluate(() => window.__perf.listReady))
    if (i === 0) bytes = await p.evaluate(() => performance.getEntriesByType('resource').concat(performance.getEntriesByType('navigation')).reduce((s, e) => s + (e.transferSize || 0), 0))
    await c.close()
  }
  save('cold.noCache.listReadyMs', stats(fresh))
  save('cold.noCache.transferKB', Math.round(bytes / 1024))
}

// ============ 2. 切换会话 ============
if (want('switch')) {
  await openChat(page)
  // 没打开过的会话（要走网络拉第一页）
  const first = []
  for (let g = 10; g < 60; g++) first.push(await clickSwitch(page, groupName(g), groupLastTag(g)))
  save('switch.firstOpenMs', stats(first))
  // 已经打开过的两个会话来回切（内存里有）
  const cached = []
  for (let i = 0; i < N; i++) {
    const g = i % 2 ? 10 : 11
    cached.push(await clickSwitch(page, groupName(g), groupLastTag(g)))
  }
  save('switch.cachedMs', stats(cached))
  // 刷新页面后再打开同一个会话（内存没了，本地也没存）
  const reload = []
  for (let i = 0; i < 20; i++) {
    await openChat(page)
    reload.push(await clickSwitch(page, groupName(12), groupLastTag(12)))
  }
  save('switch.afterReloadMs', stats(reload))
  // 长会话（10 万条）第一次打开
  const longOpen = []
  for (let i = 0; i < 10; i++) {
    await openChat(page)
    longOpen.push(await clickSwitch(page, '基线 同事1', 'L100001'))
  }
  save('switch.longChatFirstOpenMs', stats(longOpen))
}

// ============ 3. 发送、输入、新消息，随已加载条数变化 ============
async function composer(p) {
  const c = p.getByRole('combobox', { name: /^发消息给/ })
  await c.click()
  return c
}
async function sendTest(p, label, n) {
  const c = await composer(p)
  const local = []
  const confirmed = []
  for (let i = 0; i < n; i++) {
    const tag = `perf-${label}-${Date.now()}-${i}`
    await c.fill(tag)
    await p.evaluate((tag) => {
      window.__p = window.__perf.waitFor(() => [...document.querySelectorAll('.msg-scroll [role=log] > *')].slice(-3).some((e) => e.textContent.includes(tag)))
      window.__q = window.__perf.waitFor(() => {
        const el = [...document.querySelectorAll('.msg-scroll .msg')].slice(-3).find((e) => e.textContent.includes(tag))
        return !!el && !el.querySelector('.msg-status')
      })
    }, tag)
    await p.keyboard.press('Enter')
    local.push(await settle(p))
    confirmed.push(await p.evaluate(() => window.__q.then((t) => t - window.__perf.t0, () => -1)))
  }
  save(`send.${label}.localBubbleMs`, stats(local))
  save(`send.${label}.serverConfirmedMs`, stats(confirmed))
}
async function typingTest(p, label) {
  const c = await composer(p)
  await c.fill('')
  await p.evaluate(() => { window.__perf.typing = []; window.__perf.recordTyping = true })
  await p.keyboard.type('abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz01', { delay: 60 })
  const xs = await p.evaluate(() => { window.__perf.recordTyping = false; return window.__perf.typing })
  await c.fill('')
  save(`typing.${label}.keyToPaintMs`, stats(xs))
}
async function incomingTest(p, label, n, sender, conversationId) {
  const lat = []
  for (let i = 0; i < n; i++) {
    const tag = `incoming-${label}-${Date.now()}-${i}`
    await p.evaluate((tag) => {
      window.__p = window.__perf.waitFor(() => [...document.querySelectorAll('.msg-scroll .msg')].slice(-3).some((e) => e.textContent.includes(tag)))
    }, tag)
    const t0 = Date.now()
    await sender.post(`/api/conversations/${conversationId}/messages`, { clientMsgId: randomUUID(), body: tag })
    const painted = await p.evaluate(() => window.__p.then((t) => performance.timeOrigin + t, () => -1))
    lat.push(painted < 0 ? -1 : painted - t0)
    await p.waitForTimeout(100)
  }
  save(`incoming.${label}.postToPaintMs`, stats(lat))
}

if (want('interact')) {
  const sender = await H.apiDevice()
  await sender.login(A.people[1].email, H.PASSWORD)
  for (const target of [50, 2000]) {
    await openChat(page)
    await clickSwitch(page, '基线 同事2', 'perf|#|incoming')
    const loaded = await loadUpTo(page, target)
    if (target > 50) {
      save(`paging.medium.upTo${target}.pageMs`, stats(loaded.times.map((t) => t.ms)))
      save(`paging.medium.upTo${target}.anchorTopPx`, stats(loaded.times.map((t) => Math.abs(t.anchorTop ?? -1))))
    }
    // 回到底部
    await page.evaluate(() => { const s = document.querySelector('.msg-scroll'); s.scrollTop = s.scrollHeight })
    await page.waitForTimeout(500)
    const label = `loaded${loaded.n}`
    save(`dom.medium.${label}`, await dom(page))
    await typingTest(page, label)
    await sendTest(page, label, target > 50 ? Math.min(N, 50) : N)
    await incomingTest(page, label, target > 50 ? 30 : 50, sender, A.mediumChat)
    save(`scroll.medium.${label}`, await frameTest(page, target > 50 ? 20 : 10))
  }
  await sender.dispose()
}

// ============ 4. 长会话往上翻很远 ============
if (want('long')) {
  await openChat(page)
  await clickSwitch(page, '基线 同事1', 'L100001')
  const marks = {}
  for (const target of [1000, 3000, 5000]) {
    const r = await loadUpTo(page, target)
    marks[target] = r
    save(`paging.long.upTo${target}.pageMs`, stats(r.times.map((t) => t.ms)))
    save(`dom.long.loaded${r.n}`, await dom(page))
  }
  await page.evaluate(() => { const s = document.querySelector('.msg-scroll'); s.scrollTop = s.scrollHeight })
  await page.waitForTimeout(500)
  save('scroll.long.loaded5000', await frameTest(page, 20))
  await typingTest(page, 'long5000')
}

await browser.close()
console.log('done')
