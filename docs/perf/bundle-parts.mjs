// 主文件里每一块占多少（按源码映射把打包后的字符算到来源上）
import { readFileSync, readdirSync } from 'node:fs'; import { zstdCompressSync } from 'node:zlib'
const f = readdirSync('dists/map/assets').find((x) => /^index-.*\.js$/.test(x)); const js = readFileSync(`dists/map/assets/${f}`, 'utf8').split('\n'); const m = JSON.parse(readFileSync(`dists/map/assets/${f}.map`, 'utf8'))
const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; const dec = (s) => { const o = []; let v = 0, sh = 0; for (const c of s) { const d = B.indexOf(c); v |= (d & 31) << sh; if (d & 32) sh += 5; else { o.push(v & 1 ? -(v >> 1) : v >> 1); v = sh = 0 } } return o }
let src = 0; const by = {}; const text = {}
m.mappings.split(';').forEach((line, i) => { let col = 0, prev = null; const segs = line ? line.split(',').map((s) => { const d = dec(s); col += d[0]; if (d.length > 1) src += d[1]; return [col, d.length > 1 ? src : -1] }) : []
  segs.forEach(([c, s], k) => { const end = segs[k + 1]?.[0] ?? js[i].length; const p = s < 0 ? '?' : m.sources[s]; const n = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(p.replace(/\\/g, '/')); const g = n ? 'npm:' + n[1] : /src\/([^/]+)/.exec(p) ? 'src/' + (/src\/i18n\/(\w+)/.exec(p) ? 'i18n/' + /src\/i18n\/(\w+)/.exec(p)[1] : /src\/([^/]+)/.exec(p)[1]) : p; by[g] = (by[g] ?? 0) + end - c; text[g] = (text[g] ?? '') + js[i].slice(c, end) }) })
console.log(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 24).map(([k, v]) => `${k} ${Math.round(v / 1024)}K 压缩约${Math.round(zstdCompressSync(Buffer.from(text[k])).length / 1024)}K`).join('\n'))
