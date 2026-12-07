import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 离开（黄点）：甲的页面藏起来或 3 分钟没动 → 乙在私聊标题和左栏看到黄点和「离开」；甲一动 → 回到「在线」

/** 假装标签页被藏起来 / 回到前台：改 document 的可见状态再发 visibilitychange（和浏览器切标签时一样） */
async function setPageHidden(page: Page, hidden: boolean) {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

/** 甲、乙两个新人，各自登录；乙打开和甲的私聊，甲也在聊天里。返回两个页面 */
async function twoPeopleInDm(
  browser: Parameters<typeof newDevice>[0],
  request: Parameters<typeof newEmployee>[0],
  setup?: (page: Page) => Promise<void>,
) {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = await newDevice(browser)
  await setup?.(a.page)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)

  await startChatThroughUi(b.page, [userA.email])
  await expect(b.page).toHaveURL(/\/chat\/c\//)
  const sub = b.page.locator('.convo-sub')
  await expect(sub).toContainText('在线', { timeout: 15_000 })
  return { a: a.page, b: b.page, sub, nameA }
}

test('away: a hidden page turns the colleague yellow, coming back turns them green', async ({ browser, request }) => {
  const { a, b, sub, nameA } = await twoPeopleInDm(browser, request)
  const dot = b.locator('.convo-item', { hasText: nameA }).locator('.presence-dot')
  await expect(dot).toHaveClass(/is-online/)

  // 甲切走标签页：乙看到「离开」和黄点
  await setPageHidden(a, true)
  await expect(sub).toContainText('离开', { timeout: 10_000 })
  await expect(dot).toHaveClass(/is-away/)
  await expect(dot).not.toHaveClass(/is-online/)

  // 甲切回来：马上算在用
  await setPageHidden(a, false)
  await expect(sub).toContainText('在线', { timeout: 10_000 })
  await expect(sub).not.toContainText('离开')
  await expect(dot).toHaveClass(/is-online/)

  // 再离开一次，这次用动鼠标回来（藏着的页面收不到操作，所以先显示再动）
  await setPageHidden(a, true)
  await expect(sub).toContainText('离开', { timeout: 10_000 })
  await setPageHidden(a, false)
  await a.mouse.move(120, 160)
  await a.mouse.move(180, 220)
  await expect(sub).toContainText('在线', { timeout: 10_000 })
})

test('away: three minutes without moving turns the colleague yellow, a mouse move turns them green', async ({
  browser,
  request,
}) => {
  // 假时钟在页面加载前装好；只让时间自己走（不停），快进时定时器会一次跑完
  const { a, sub } = await twoPeopleInDm(browser, request, async (page) => {
    await page.clock.install()
  })

  // 甲 3 分钟没动：快进到超过 3 分钟
  await a.clock.fastForward('03:05')
  await expect(sub).toContainText('离开', { timeout: 15_000 })

  // 甲动一下鼠标：马上回来
  await a.mouse.move(100, 140)
  await a.mouse.move(160, 200)
  await expect(sub).toContainText('在线', { timeout: 15_000 })
})
