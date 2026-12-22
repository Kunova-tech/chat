import { randomUUID } from 'node:crypto'
import { expect, test, type Browser, type APIRequestContext, type Page } from '@playwright/test'
import { api, newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 往上翻历史：旧消息还在路上时，来了新消息、人接着往下滚，眼前看着的都不能跳；很早的消息有了表情，中间不能缺一段；
// 翻了很多再离开，回来只画最新的，往上翻照样翻得到全部。

test.use({ viewport: { width: 1280, height: 800 } })
test.setTimeout(90_000)

const olderUrl = /\/messages\?.*before=/
const list = (page: Page) => page.locator('.msg-scroll')
const row = (page: Page, n: number) => page.locator('.msg', { has: page.getByText(`第 ${n} 条`, { exact: true }) })
/** 屏幕上（已经挂着的）是哪几条，按显示的顺序 */
const numbers = (page: Page) => page.locator('.msg-scroll .msg .msg-body').evaluateAll((all) =>
  all.map((el) => /第 (\d+) 条/.exec(el.textContent ?? '')?.[1]).filter((n) => n !== undefined).map(Number))
const topOf = async (page: Page, n: number) => (await row(page, n).boundingBox())!.y

/** 甲乙两个人，乙给甲发了 count 条；甲开着这个聊天 */
async function chatWith(browser: Browser, request: APIRequestContext, count: number) {
  const stamp = Date.now()
  const userA = await newEmployee(request, `甲 ${stamp}`)
  const userB = await newEmployee(request, `乙 ${stamp}`)
  const a = (await newDevice(browser)).page
  const b = (await newDevice(browser)).page
  await signInThroughUi(b, userB.email, userB.password)
  await startChatThroughUi(b, [userA.email])
  const id = /\/c\/([^/?]+)/.exec(b.url())![1]
  const send = (body: string) => api<{ id: string }>(b, 'POST', `/api/conversations/${id}/messages`, { clientMsgId: randomUUID(), body })
  // 在页面里一条接一条发（一条条从测试里发太慢）
  const sent = await b.evaluate(async ({ id, count }) => {
    const token = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='))!.split('=')[1])
    const ids: string[] = []
    for (let n = 1; n <= count; n++) {
      const res = await fetch(`/api/conversations/${id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
        body: JSON.stringify({ clientMsgId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, body: `第 ${n} 条` }),
      })
      if (!res.ok) throw new Error(`send ${n} → ${res.status}`)
      ids.push((await res.json()).id)
    }
    return ids
  }, { id, count })
  await signInThroughUi(a, userA.email, userA.password)
  await a.locator('.convo-item', { hasText: `乙 ${stamp}` }).click()
  await expect(row(a, count)).toBeVisible()
  return { a, b, id, sent, send }
}

/** 拦住「更早的消息」，放行之前一直等着 */
async function holdOlder(page: Page) {
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route(olderUrl, async (route) => {
    await gate
    await route.continue()
  })
  return async () => {
    release()
    await page.waitForResponse(olderUrl)
  }
}

/** 一直翻到最早的一条 */
async function scrollToStart(page: Page) {
  await expect(async () => {
    await list(page).evaluate((el) => { el.scrollTop = 0 })
    await expect(row(page, 1)).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 30_000 })
}

test('what you are reading stays put when a new message and older ones arrive together', async ({ browser, request }) => {
  const { a, send } = await chatWith(browser, request, 120)
  // iPhone 的 Safari 没有「滚动锚定」，上面插进内容不会自己补位：这里关掉，全靠列表自己算
  await a.addStyleTag({ content: '.msg-scroll { overflow-anchor: none }' })
  const release = await holdOlder(a)
  const asked = a.waitForRequest(olderUrl, { timeout: 15_000 })
  // 刚打开时可能正好也在拉，多滚几下，直到它真的去要更早的
  let waiting = true
  void asked.then(() => { waiting = false })
  await expect(async () => {
    await list(a).evaluate((el) => { el.scrollTop = el.scrollTop < 100 ? 600 : 60 })
    await a.waitForTimeout(150)
    expect(waiting).toBe(false)
  }).toPass({ timeout: 10_000 })
  await list(a).evaluate((el) => { el.scrollTop = 60 })
  // 旧消息还没回来：乙又发了一条，甲自己往下滚了一点
  await send('刚发的新消息')
  await expect(a.getByText('刚发的新消息', { exact: true }).last()).toBeAttached()
  await expect.soft(a.locator('.jump-latest-dot')).toBeVisible()
  await list(a).evaluate((el) => { el.scrollTop += 240 })
  await a.waitForTimeout(100)
  const reading = (await numbers(a))[8]
  const before = await topOf(a, reading)
  await release()
  await expect(row(a, 40)).toBeAttached()
  await a.waitForTimeout(200)
  expect(Math.abs((await topOf(a, reading)) - before)).toBeLessThanOrEqual(2)
})

test('a reaction on a message far above leaves no hole in the history', async ({ browser, request }) => {
  const { a, b, sent } = await chatWith(browser, request, 130)
  await api(b, 'POST', `/api/messages/${sent[4]}/reactions`, { emoji: '👍' })
  await a.waitForTimeout(800)
  await scrollToStart(a)
  expect(await numbers(a)).toEqual(Array.from({ length: 130 }, (_, i) => i + 1))
})

test('coming back to a chat scrolled far up shows only the latest, and everything can still be reached', async ({ browser, request }) => {
  const { a, id } = await chatWith(browser, request, 260)
  await scrollToStart(a)
  expect(await numbers(a)).toHaveLength(260)
  await a.locator('.rail').getByRole('link', { name: '日历' }).click()
  await expect(list(a)).toHaveCount(0)
  await a.goBack()
  await expect(a).toHaveURL(new RegExp(id))
  await expect(row(a, 260)).toBeInViewport()
  expect(await numbers(a)).toEqual(Array.from({ length: 50 }, (_, i) => i + 211))
  await scrollToStart(a)
  expect(await numbers(a)).toEqual(Array.from({ length: 260 }, (_, i) => i + 1))
})
