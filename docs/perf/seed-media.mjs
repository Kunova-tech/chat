// 图片很多的会话：7 个人的群，约 1000 条消息（600 张图、12 个视频，其余文字）。跑法同 seed.mjs，要先造好 media/ 里的图
import { readFileSync, writeFileSync } from 'node:fs'
// 图用 ffmpeg 造：gradients=s=1600x1200:n=6:speed=0.3,noise=alls=9:allf=t 出 540 张 p001.jpg…，4000x3000 出 40 张 big01.jpg…，testsrc2 出 8 秒的 v.mp4
import { randomUUID } from 'node:crypto'
const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { request } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)
const A = JSON.parse(readFileSync('accounts.json', 'utf8'))
const all = [A.me, ...A.people]
const devs = []
for (const u of all) {
  const d = await H.apiDevice(); await d.login(u.email, H.PASSWORD)
  const c = await request.newContext({ baseURL: process.env.E2E_BASE_URL })
  await c.post('/api/auth/login', { data: { email: u.email, password: H.PASSWORD }, headers: { 'X-XSRF-TOKEN': await token(c) } })
  devs.push({ d, c })
}
async function token(c) {
  const f = async () => (await c.storageState()).cookies.find((x) => x.name === 'XSRF-TOKEN')?.value
  if (!(await f())) await c.get('/api/auth/csrf')
  return decodeURIComponent((await f()) ?? '')
}
const pad = (n, w) => String(n).padStart(w, '0')
async function up(v, cid, file, name, mimeType) {
  const r = await v.c.post(`/api/conversations/${cid}/attachments`, { headers: { 'X-XSRF-TOKEN': await token(v.c) },
    multipart: { file: { name, mimeType, buffer: readFileSync(`media/${file}`) } }, timeout: 120000 })
  if (!r.ok()) throw new Error(`${r.status()} ${await r.text()}`)
  return (await r.json()).id
}
const g = await devs[0].d.post('/api/chats/groups', { name: '基线 图片群', userIds: A.people.map((p) => p.id) })
let p = 1, big = 1, vid = 0, n = 0
const say = (v, body, ids) => v.d.post(`/api/conversations/${g.id}/messages`, { clientMsgId: randomUUID(), body, ...(ids ? { attachmentIds: ids } : {}) })
// 每轮：一条单图、一条四图相册或视频、几句话；最后 40 张大图各一条
for (let i = 0; p <= 540; i++) {
  const v = devs[i % 7]
  const k = i % 3 === 0 ? 4 : 1
  const names = []
  for (let j = 0; j < k && p <= 540; j++) names.push(`p${pad(p++, 3)}.jpg`)
  const ids = await Promise.all(names.map((f) => up(v, g.id, f, f, 'image/jpeg')))
  await say(v, i % 4 === 0 ? `现场照片 #${i}` : '', ids); n++
  if (i % 24 === 5 && vid < 12) { vid++; await say(v, '', [await up(v, g.id, 'v.mp4', `v${vid}.mp4`, 'video/mp4')]); n++ }
  for (let j = 0; j < 2; j++) { await say(devs[(i + j + 1) % 7], ['好的', '收到，我下午看一下', '这张拍得清楚，发给客户吧，尾款的事我晚上再问一下财务。'][(i + j) % 3] + ` #${i}-${j}`); n++ }
}
for (; big <= 40; big++) { const v = devs[big % 7]; await say(v, '', [await up(v, g.id, `big${pad(big, 2)}.jpg`, `big${big}.jpg`, 'image/jpeg')]); n++ }
A.mediaChat = g.id
writeFileSync('accounts.json', JSON.stringify(A, null, 2))
console.log('done', { messages: n, images: p - 1 + 40, videos: vid })
process.exit(0)
