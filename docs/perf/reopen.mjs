// 翻了很多历史再离开，回来要多久：两个构建交替量。
// 用法（在 frontend/ 里）：ACCOUNTS=<accounts.json> node ../docs/perf/reopen.mjs <旧版地址> <新版地址> [CPU 降速倍数]
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const load = (p) => import(pathToFileURL(resolve(p)))
const { chromium } = await load('node_modules/@playwright/test/index.mjs')
const H = await load('e2e/helpers.ts')
const A = JSON.parse(readFileSync(process.env.ACCOUNTS, 'utf8'))
const [, , oldUrl, newUrl, cpu = '4'] = process.argv
const ROUNDS = Number(process.env.N ?? 12)
const LOAD = Number(process.env.LOAD ?? 2000)

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const count = (page) => page.locator('.msg-scroll .msg').count()

async function open(url) {
  const context = await browser.newContext({ baseURL: url, viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await context.newPage()
  await H.signInThroughUi(page, A.me.email, H.PASSWORD)
  await page.goto(`/chat/c/${A.mediumChat}`)
  await page.locator('.msg-scroll .msg').first().waitFor()
  for (let n = await count(page); n < LOAD && (await page.locator('.msg-loading-older').count()); n = await count(page)) {
    await page.evaluate(() => { document.querySelector('.msg-scroll').scrollTop = 0 })
    await page.waitForFunction((n) => document.querySelectorAll('.msg-scroll .msg').length > n || !document.querySelector('.msg-loading-older'), n)
  }
  const loaded = await count(page)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(cpu) })
  return { page, loaded, times: [], shown: 0 }
}

/** 点一下会话，到它最新的一条画出来 */
const go = (page, id) => page.evaluate(async (id) => {
  const link = [...document.querySelectorAll('a')].find((a) => a.getAttribute('href')?.endsWith(`/c/${id}`))
  const before = document.querySelector('.msg-scroll .msg:last-of-type')?.id
  const t0 = performance.now()
  link.click()
  for (;;) {
    await new Promise((r) => requestAnimationFrame(r))
    const rows = document.querySelectorAll('.msg-scroll .msg')
    if (location.pathname.endsWith(id) && rows.length > 0 && rows[rows.length - 1].id !== before) break
    if (performance.now() - t0 > 20000) return -1
  }
  await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) })
  return performance.now() - t0
}, id)

const started = Date.now()
const log = (text) => console.error(`${((Date.now() - started) / 1000).toFixed(1)} s ${text}`)
const sides = await Promise.all([open(oldUrl), open(newUrl)])
log(`loaded ${sides.map((s) => s.loaded)}`)
const other = await sides[0].page.evaluate((skip) => [...document.querySelectorAll('.convo-item a, a.convo-item')]
  .map((a) => a.getAttribute('href')?.split('/c/')[1]).find((id) => id && id !== skip), A.mediumChat)
for (let i = 0; i < ROUNDS; i++) {
  for (const s of i % 2 ? [...sides].reverse() : sides) {
    await go(s.page, other)
    await s.page.waitForTimeout(400)
    s.times.push(await go(s.page, A.mediumChat))
    s.shown = await count(s.page)
    log(`${s === sides[1] ? 'new' : 'old'} ${Math.round(s.times.at(-1))} ms, ${s.shown} shown`)
    await s.page.waitForTimeout(400)
  }
}
const at = (list, p) => Math.round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))])
sides.forEach((s, i) => console.log(JSON.stringify({
  version: i ? 'new' : 'old', cpu: Number(cpu), loaded: s.loaded, shownOnReturn: s.shown, p50: at(s.times, 0.5), p95: at(s.times, 0.95), times: s.times.map(Math.round),
})))
await browser.close()
