// 第一次打开、再次打开、更新后打开各要多久。自带限速服务器：静态文件像线上一样 zstd 压缩，接口转给测试后端 :8093，
// 所有响应排队共用一条带宽，每个请求先等一个来回。用法：node first-open.mjs <fast4g|slow4g|pc> [次数]；DISTS=dists 里先后两版的文件夹，TAG=结果文件名的后缀
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import http from 'node:http'; import net from 'node:net'; import { zstdCompressSync, gzipSync } from 'node:zlib'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { chromium } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const NET = { fast4g: { kbps: 9000, rtt: 80, cpu: 4 }, slow4g: { kbps: 1600, rtt: 150, cpu: 4 }, pc: { kbps: 100000, rtt: 10, cpu: 1 } }
const name = process.argv[2], N = Number(process.argv[3] ?? 5), { kbps, rtt, cpu } = NET[name]
const PORT = { fast4g: 5190, slow4g: 5193, pc: 5194 }[name], BASE = `http://localhost:${PORT}`
process.env.E2E_BASE_URL = BASE
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const [V1, V2] = (process.env.DISTS ?? 'a,b').split(',') // 先后两版的文件夹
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
const out = {}; const add = (k, v) => (out[k] ??= []).push(v)
for (let i = 0; i < N; i++) {
  dist = V1
  const guest = await browser.newContext(opts); const g = await open(guest, '/login', 'input[type=password]'); add('没登录第一次开：登录页', g); delete g.p; await guest.close()
  const ctx = await browser.newContext({ ...opts, storageState: { cookies, origins: [] } })
  const one = await open(ctx, '/chat', '.convo-item'); const t = performance.now(); const q = await quiet(t); add('已登录第一次开：聊天列表', { ms: one.ms, kb: one.kb, staticKb: one.staticKb, allKb: kb(), allMs: one.ms + q })
  await one.p.evaluate(() => navigator.serviceWorker.ready); await wait(1500); await one.p.close()
  const two = await open(ctx, '/chat', '.convo-item'); await quiet(performance.now()); add('再次打开，没有新版本', { ms: two.ms, staticKb: kb('static'), allKb: kb() }); await two.p.close()
  dist = V2
  const start = performance.now(); const three = await open(ctx, '/chat', '.convo-item')
  await three.p.waitForFunction(async () => (await caches.keys()).length && !!(await (async () => { for (const k of await caches.keys()) if (k.includes('precache')) for (const r of await (await caches.open(k)).keys()) if (/index-.*\.js/.test(r.url) && ![...document.scripts].some((s) => s.src === r.url.split('?')[0])) return true })()), null, { timeout: 90000, polling: 200 }).catch(() => {})
  const q3 = await quiet(start); add('部署后第一次开（先用旧版、后台下新版）', { ms: three.ms, readyMs: q3, staticKb: kb('static'), files: log.filter((x) => x[2] === 'static').map((x) => x[0]).length })
  log = []; const r0 = performance.now(); await three.p.reload({ waitUntil: 'commit' }); await three.p.locator('.convo-item').first().waitFor(); add('刷新换上新版', { ms: Math.round(performance.now() - r0), staticKb: kb('static') })
  shaped = false; await ctx.close()
}
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
for (const [k, v] of Object.entries(out)) console.log(name, k, JSON.stringify(Object.fromEntries(Object.keys(v[0]).map((f) => [f, med(v.map((x) => x[f]))]))), 'ms:', v.map((x) => x.ms).join('/'))
writeFileSync(`first-open-${name}${process.env.TAG ?? ''}.json`, JSON.stringify(out, null, 1)); process.exit(0)
