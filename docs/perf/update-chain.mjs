// 旧版 → 修好的 → 下一版：service worker 换不换、有没有提示、刷新后是哪一版（dists/ 里先打好 old-a、old-b、fix-a、fix-b、fix-c）
// 第一次打开、再次打开、更新后打开各要多久。自带限速服务器：静态文件像线上一样 zstd 压缩，接口转给测试后端 :8093，
// 所有响应排队共用一条带宽，每个请求先等一个来回。用法：node first-open.mjs <fast4g|slow4g|pc> [次数]；DISTS=dists 里先后两版的文件夹，TAG=结果文件名的后缀
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import http from 'node:http'; import net from 'node:net'; import { zstdCompressSync, gzipSync } from 'node:zlib'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const NET = { fast4g: { kbps: 9000, rtt: 80, cpu: 4 }, slow4g: { kbps: 1600, rtt: 150, cpu: 4 }, pc: { kbps: 100000, rtt: 10, cpu: 1 } }
const name = process.argv[2], N = Number(process.argv[3] ?? 5), { kbps, rtt, cpu } = NET[name]
const PORT = { fast4g: +(process.env.P ?? 5190), slow4g: 5193, pc: 5194 }[name], BASE = `http://localhost:${PORT}`
process.env.E2E_BASE_URL = BASE
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const [V1, V2] = (process.env.DISTS ?? 'old-a,new-b').split(',') // 先后两版的文件夹
let dist = V1, shaped = false, free = 0, log = []
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function send(res, buf) { // 16 KB 一块，全部请求排同一条队
  if (!shaped) return void res.end(buf)
  for (let i = 0; i < buf.length; i += 16384) { const c = buf.subarray(i, i + 16384); free = Math.max(free, performance.now()) + (c.length * 8) / kbps; await wait(Math.max(0, free - performance.now())); if (res.destroyed) return; res.write(c) }
  res.end()
}
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2', webmanifest: 'application/manifest+json' }
const cache = new Map()
const server = http.createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  if (shaped) await wait(rtt)
  if (/^\/(api|ws)/.test(path)) {
    const up = http.request({ port: 8093, method: req.method, path: req.url, headers: req.headers }, (r) => { const ch = []; r.on('data', (c) => ch.push(c)); r.on('end', () => {
      let b = Buffer.concat(ch); const h = { ...r.headers }; delete h['transfer-encoding']; delete h['content-length']
      if (/json/.test(h['content-type'] ?? '') && b.length > 512) { b = gzipSync(b); h['content-encoding'] = 'gzip' }
      log.push([path, b.length, 'api']); res.writeHead(r.statusCode, h); b.length ? send(res, b) : res.end() }) })
    up.on('error', () => { res.statusCode = 502; res.end() }); return void req.pipe(up)
  }
  const f = path !== '/' && existsSync(`dists/${dist}${path}`) ? path : '/index.html', key = dist + f
  if (!cache.has(key)) { const raw = readFileSync(`dists/${dist}${f}`); const t = f.split('.').pop(); const z = /png|webp|woff2/.test(t) ? null : zstdCompressSync(raw); cache.set(key, { b: z ?? raw, z: !!z, t }) }
  const { b, z, t } = cache.get(key), etag = `"${b.length}-${key}"`
  const head = { 'content-type': TYPES[t] ?? 'application/octet-stream', etag, ...(/html$|sw\.js$/.test(f) ? { 'cache-control': 'no-cache' } : {}), ...(z ? { 'content-encoding': 'zstd' } : {}) }
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); return void res.end() }
  log.push([f, b.length, 'static']); res.writeHead(200, head); send(res, b)
})
server.on('upgrade', (req, s, h) => { const u = net.connect(8093, 'localhost', () => { u.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n'); u.write(h); u.pipe(s).pipe(u) }); u.on('error', () => s.destroy()); s.on('error', () => u.destroy()) })
await new Promise((r) => server.listen(PORT, r))
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const opts = { baseURL: BASE, viewport: cpu > 1 ? { width: 390, height: 844 } : { width: 1440, height: 900 }, locale: 'zh-CN' }
const c0 = await browser.newContext(opts); const p0 = await c0.newPage(); await H.signInThroughUi(p0, A.me.email, H.PASSWORD)
const { cookies } = await c0.storageState(); await c0.close()
const kb = (kind) => Math.round(log.filter((x) => !kind || x[2] === kind).reduce((s, x) => s + x[1], 0) / 1024)
async function open(ctx, path, sel) {
  const p = await ctx.newPage(); if (cpu > 1) await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: cpu })
  log = []; free = 0; shaped = true; const t0 = performance.now()
  p.goto(path).catch(() => {}); await p.locator(sel).first().waitFor({ timeout: 90000 })
  return { p, ms: Math.round(performance.now() - t0), kb: kb(), staticKb: kb('static') }
}
/** 等下载停下来（连续 1.5 秒没有新请求、队列空） */
const quiet = async (t0) => { let n = -1, since = performance.now(); for (;;) { if (log.length !== n || free > performance.now()) { n = log.length; since = performance.now() } if (performance.now() - since > 1500) return Math.round(since - t0); await wait(100) } }

// 旧版 → 新版：提示、关于页版本号、检查更新、缓存里不留旧文件

const ctx = await browser.newContext({ ...opts, viewport: { width: 1440, height: 900 }, storageState: { cookies, origins: [] } }); let p = await ctx.newPage()
p.on('console', (m) => /error/i.test(m.type()) && console.log('console', m.text().slice(0, 200)))
const st = () => p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); const n = {}; for (const k of await caches.keys()) n[k.slice(0, 18)] = (await (await caches.open(k)).keys()).length
  return { page: document.querySelector('script[src*=index-]').src.split('/').pop(), installing: r?.installing?.state, waiting: r?.waiting?.state, active: r?.active?.state, n } }).catch((e) => 'nav ' + e.message.slice(0, 50))

shaped = false; let nav = 0; p.on('framenavigated', (f) => { if (f === p.mainFrame()) nav++ })
const page = () => p.evaluate(() => ({ main: document.querySelector('script[src*=index-]').src.split('/').pop(), ver: document.querySelector('meta[name=app-version]')?.content.slice(0, 7) ?? '旧格式', banner: document.querySelector('.update-banner')?.innerText.replace(/\n/g, ' ') ?? null }))
dist = 'old-a'; await p.goto('/chat'); await p.locator('.convo-item').first().waitFor(); await wait(3000); await p.reload(); await p.locator('.convo-item').first().waitFor(); await wait(1000); p.on('requestfailed', (r) => console.log('  失败', r.url().slice(0, 110), r.failure()?.errorText)); console.log('old-a（第二次打开）', JSON.stringify(await page()))
for (const [d, note] of [['old-b', '线上现在：新版卡在排队'], ['fix-a', '部署修好的'], ['fix-b', '只换提交号'], ['fix-c', '界面改了一行字']]) {
  dist = d; await p.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update() }); await wait(4500)
  console.log(note, JSON.stringify(await st()), JSON.stringify(await page()))
  if ((await page()).banner) { await p.getByRole('button', { name: '刷新' }).click(); await p.locator('.convo-item').first().waitFor(); await wait(800); console.log('  点「刷新」后', JSON.stringify(await page())) }
}
process.exit(0)