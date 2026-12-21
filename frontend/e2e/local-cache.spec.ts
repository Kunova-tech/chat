import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 本地缓存（chat/localCache.ts）：甲看过和乙的聊天以后断网、刷新页面，聊天列表和看过的消息都还在（不是「连不上服务器」）；
// 断网期间乙发的消息，甲连上网以后补回来。退出登录后再登录别人，看不到甲存着的。

test.use({ viewport: { width: 1280, height: 800 } })

const send = async (page: Page, to: string, text: string) => {
  await page.getByPlaceholder(`发消息给 ${to}`).fill(text)
  await page.keyboard.press('Enter')
  await expect(page.locator('.msg', { hasText: text })).not.toContainText('发送中')
}

test('after seeing a chat, a reload without network still shows it; what came meanwhile arrives once back online', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = await newDevice(browser)
  // 断网打开页面要正式构建的 service worker：开发服务器的页面（一个个模块现编）断网打不开。GitHub 上每天跑的 e2e 用正式构建
  await a.page.goto('/')
  test.skip(await a.page.evaluate(() => !!document.querySelector('script[src="/@vite/client"]')), '要用正式构建跑（npm run build 后 vite preview，设 E2E_BASE_URL）')
  const b = (await newDevice(browser)).page
  await signInThroughUi(a.page, userA.email, userA.password)
  await signInThroughUi(b, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  const first = `看过的消息 ${stamp}`
  await send(a.page, nameB, first)
  await b.locator('.convo-item', { hasText: nameA }).click()
  const reply = `乙的回复 ${stamp}`
  await send(b, nameA, reply)
  await expect(a.page.locator('.msg', { hasText: reply })).toBeVisible()
  // 存到本机是攒一下再存的（约 1 秒）；service worker 也要先装好，断网时页面本身才打得开
  await a.page.waitForTimeout(2000)
  await a.page.evaluate(() => navigator.serviceWorker?.ready)

  await a.context.setOffline(true)
  await a.page.reload()
  await expect(a.page.getByRole('heading', { name: '连不上服务器' })).toHaveCount(0)
  await expect(a.page.locator('.convo-item', { hasText: nameB })).toBeVisible()
  await expect(a.page.locator('.msg', { hasText: first })).toBeVisible()
  await expect(a.page.locator('.msg', { hasText: reply })).toBeVisible()

  // 断网期间乙又发了一条：甲连上网以后补回来
  const meanwhile = `断网时乙发的 ${stamp}`
  await send(b, nameA, meanwhile)
  await a.context.setOffline(false)
  await expect(a.page.locator('.msg', { hasText: meanwhile })).toBeVisible({ timeout: 15_000 })
  await expect(a.page.locator('.msg', { hasText: first })).toHaveCount(1)

  // 甲退出登录，同一个浏览器里乙登录：看不到甲的聊天
  await a.page.getByRole('button', { name: '退出登录' }).click()
  await expect(a.page.getByRole('heading', { name: '登录 Chat' })).toBeVisible()
  const left = await a.page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const req = indexedDB.open('chat-cache')
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains('entries')) return resolve(0)
          const count = db.transaction('entries', 'readonly').objectStore('entries').count()
          count.onsuccess = () => resolve(count.result)
        }
        req.onerror = () => resolve(-1)
      }),
  )
  expect(left).toBe(0)
})
