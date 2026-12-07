import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 离开（黄点）：甲的页面藏起来或在前台但没动，过了 3 分钟 → 乙在私聊标题和左栏看到黄点和「离开」；甲回来或一动 → 回到「在线」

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

// 两个测试都在甲的页面里装假时钟（页面加载前装好），用 fastForward 跳过 3 分钟。
// 注意：快进也会让 stompjs 的心跳检查以为连接断了，甲的页面会重连；离开状态就是靠「重连后再报一次」到达服务器的。
// 这是真实会走的路径（网络断了又连上也一样），所以不另外绕开。
const withFakeClock = async (page: Page) => {
  await page.clock.install()
}

test('away: a page hidden for 3 minutes turns the colleague yellow, coming back turns them green', async ({ browser, request }) => {
  const { a, b, sub, nameA } = await twoPeopleInDm(browser, request, withFakeClock)
  const dot = b.locator('.convo-item', { hasText: nameA }).locator('.presence-dot')
  await expect(dot).toHaveClass(/is-online/)

  // 甲切走标签页（不马上变黄），过了 3 分钟：乙看到「离开」和黄点
  await setPageHidden(a, true)
  await a.clock.fastForward('03:05')
  await expect(sub).toContainText('离开', { timeout: 15_000 })
  await expect(dot).toHaveClass(/is-away/)
  await expect(dot).not.toHaveClass(/is-online/)

  // 甲切回来：马上算在用
  await setPageHidden(a, false)
  await expect(sub).toContainText('在线', { timeout: 15_000 })
  await expect(sub).not.toContainText('离开')
  await expect(dot).toHaveClass(/is-online/)
})

test('away: three minutes without moving turns the colleague yellow, a mouse move turns them green', async ({
  browser,
  request,
}) => {
  const { a, sub } = await twoPeopleInDm(browser, request, withFakeClock)

  // 甲的页面一直在前台，但 3 分钟没动
  await a.clock.fastForward('03:05')
  await expect(sub).toContainText('离开', { timeout: 15_000 })

  // 甲动一下鼠标：马上回来
  await a.mouse.move(100, 140)
  await a.mouse.move(160, 200)
  await expect(sub).toContainText('在线', { timeout: 15_000 })
})
