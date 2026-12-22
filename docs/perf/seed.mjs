// 性能基线的测试数据：只连 chat_perf 那套后端（经 5190 的预览服务）
// 用法：E2E_BASE_URL=http://localhost:5190 node seed.mjs（MEDIUM=0 不造 2000 条的那个私聊）
import { writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const ROOT = 'file:///C:/Users/User/chat/.claude/worktrees/harbor-chat-performance-79aea3/frontend'
const { request } = await import(`${ROOT}/node_modules/@playwright/test/index.mjs`)
const H = await import(`${ROOT}/e2e/helpers.ts`)

const req = await request.newContext({ baseURL: process.env.E2E_BASE_URL })
const people = []
const me = await H.newEmployee(req, '基线 我')
for (let i = 1; i <= 6; i++) people.push(await H.newEmployee(req, `基线 同事${i}`))
console.log('accounts ok')

async function device(u) {
  const d = await H.apiDevice()
  await d.login(u.email, H.PASSWORD)
  return d
}
const meDev = await device(me)
const devs = []
for (const p of people) devs.push(await device(p))

const TEXTS = [
  '好的',
  '收到，我下午看一下',
  '这个方案我觉得可以，但是第三部分的预算还要再和财务确认一下，尤其是外包那块。',
  '明天上午十点开会，记得带上上周的数据报表和客户反馈的汇总。',
  '👍',
  '我刚把文件发到群里了，你们有空看看有没有问题，有问题直接在文档里评论就行，我晚上统一改。周五之前要给到客户那边，时间比较紧，辛苦大家了。',
  'OK',
  '那就这么定了',
]
const text = (i) => `${TEXTS[i % TEXTS.length]} #${i}`
const send = (d, cid, body) => d.post(`/api/conversations/${cid}/messages`, { clientMsgId: randomUUID(), body })

// 长私聊（10 万条之后用 SQL 灌）
const longChat = await meDev.post('/api/chats', { userIds: [people[0].id] })
await send(meDev, longChat.id, '长私聊的第一条')

// 中等私聊：2000 条，两边交替（只量冷启动时 MEDIUM=0 跳过，省几分钟）
const mediumChat = await meDev.post('/api/chats', { userIds: [people[1].id] })
const MEDIUM = Number(process.env.MEDIUM ?? 2000)
for (let i = 0; i < MEDIUM; i++) await send(i % 3 === 0 ? meDev : devs[1], mediumChat.id, text(i))
console.log('medium ok')

// 另外 4 个私聊、194 个群，每个几条
const others = []
for (let k = 2; k < 6; k++) {
  const c = await meDev.post('/api/chats', { userIds: [people[k].id] })
  others.push(c.id)
  for (let i = 0; i < 6; i++) await send(i % 2 ? meDev : devs[k], c.id, text(i + k))
}
for (let g = 0; g < 194; g++) {
  const a = g % 6
  const b = (g + 1) % 6
  const c = await meDev.post('/api/chats/groups', { name: `基线群 ${g + 1}`, userIds: [people[a].id, people[b].id] })
  others.push(c.id)
  for (let i = 0; i < 5; i++) await send([meDev, devs[a], devs[b]][i % 3], c.id, text(g * 7 + i))
  if (g % 20 === 0) console.log('groups', g)
}

writeFileSync(
  'C:/Users/User/AppData/Local/Temp/claude/s/304637151769/scratchpad/accounts.json',
  JSON.stringify({ me, people, longChat: longChat.id, mediumChat: mediumChat.id, others }, null, 2),
)
for (const d of [meDev, ...devs]) await d.dispose()
await req.dispose()
console.log('done')
