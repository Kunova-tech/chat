import { readFileSync, readdirSync } from 'node:fs'; import { zstdCompressSync } from 'node:zlib'
const pre = (d) => [...readFileSync(`dists/${d}/sw.js`, 'utf8').matchAll(/url:"([^"]+)"/g)].map((m) => m[1])
for (const [x, y, t] of [['a', 'b', '同一份代码，只换提交号'], ['prev', 'a', '273d840 → 现在']]) {
  const old = new Map(pre(x).map((f) => [f, readFileSync(`dists/${x}/${f}`)])); let sum = 0, tot = 0; const l = []
  for (const f of pre(y)) { const b = readFileSync(`dists/${y}/${f}`), z = zstdCompressSync(b).length; tot += z; if (!old.get(f)?.equals(b)) { sum += z; l.push(`${f.replace('assets/', '')} ${Math.round(z / 1024)}K`) } }
  console.log(t, `重下 ${Math.round(sum / 1024)} / ${Math.round(tot / 1024)} KB：`, l.join(', '))
}
