import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 发件箱：甲发消息时网络不通（发消息的接口被拦下），两条停在「发送中」。刷新页面，两条还在；
// 网络恢复后自动发出去，乙收到的是这两条、各一次、顺序不乱。

test.use({ viewport: { width: 1280, height: 800 } })

const type = async (page: Page, to: string, text: string) => {
  await page.getByPlaceholder(`发消息给 ${to}`).fill(text)
  await page.keyboard.press('Enter')
}

test('messages sent while the network is down survive a reload and arrive once, in order', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = (await newDevice(browser)).page
  const b = (await newDevice(browser)).page
  await signInThroughUi(a, userA.email, userA.password)
  await signInThroughUi(b, userB.email, userB.password)
  await startChatThroughUi(a, [userB.email])
  const hello = `先打个招呼 ${stamp}`
  await type(a, nameB, hello)
  await b.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.locator('.msg', { hasText: hello })).toBeVisible()

  // 发消息的请求到不了服务器
  const sendUrl = /\/api\/conversations\/[^/]+\/messages(\?|$)/
  await a.route(sendUrl, (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fallback()))
  const first = `断网时的第一条 ${stamp}`
  const second = `断网时的第二条 ${stamp}`
  await type(a, nameB, first)
  await type(a, nameB, second)
  for (const text of [first, second]) await expect(a.locator('.msg', { hasText: text })).toContainText('发送中')

  // 刷新：网络已经好了，两条接着发
  await a.unroute(sendUrl)
  await a.reload()
  for (const text of [first, second]) await expect(a.locator('.msg', { hasText: text })).toBeVisible()
  await expect(a.locator('.msg', { hasText: second })).not.toContainText('发送中', { timeout: 10_000 })
  await expect(a.locator('.msg', { hasText: first })).not.toContainText('发送中')

  // 乙那边：各一条，先第一条后第二条
  const rows = b.locator('.msg-scroll .msg .msg-body')
  await expect(b.locator('.msg', { hasText: second })).toBeVisible()
  const texts = await rows.allTextContents()
  expect(texts.filter((t) => t.includes(first))).toHaveLength(1)
  expect(texts.filter((t) => t.includes(second))).toHaveLength(1)
  expect(texts.findIndex((t) => t.includes(first))).toBeLessThan(texts.findIndex((t) => t.includes(second)))

  // 甲再刷新一次：发出去的不会又冒出一条「发送中」
  await a.reload()
  await expect(a.locator('.msg', { hasText: second })).toBeVisible()
  await expect(a.locator('.msg', { hasText: '发送中' })).toHaveCount(0)
  await expect(a.locator('.msg', { hasText: first })).toHaveCount(1)
})
