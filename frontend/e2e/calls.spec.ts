import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 通话：两个人在两个浏览器里真的连上开发用的 LiveKit（deploy/compose.dev.yml），麦克风、摄像头是浏览器的假设备
// （playwright.config.ts 的启动参数）。浏览器只在 localhost 这类安全地址上给麦克风，所以 baseURL 要是 localhost。
// CALL_SHOTS=1 时把连上后的通话界面截图到 .superpowers/sdd/2026-12-07-calls/shots/（电脑宽度和手机宽度各一张）

const SHOTS = '../.superpowers/sdd/2026-12-07-calls/shots'

/** 通话界面（全屏、小窗、手机顶部条都是它，带 data-state） */
const callView = (page: Page) => page.locator('section.call-view')

/** 两个新员工 A、B 各自登录，A 点「新聊天」和 B 开私聊，两人都打开这个聊天 */
async function twoPeopleInADm(browser: Browser, request: APIRequestContext) {
  const stamp = Date.now()
  const nameA = `主叫 ${stamp}`
  const nameB = `被叫 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.page.getByRole('heading', { name: nameA, level: 1 })).toBeVisible()
  return { a, b, nameA, nameB }
}

test('voice call: ring, answer, both connected, hang up leaves a record', async ({ browser, request }) => {
  const { a, b, nameA } = await twoPeopleInADm(browser, request)

  // A 点「语音通话」，B 看到来电弹窗，点「接听」
  await a.page.getByRole('button', { name: '语音通话' }).first().click()
  const incoming = b.page.locator('.incoming-call')
  await expect(incoming).toContainText(`${nameA} 来电`)
  await incoming.getByRole('button', { name: '接听' }).click()
  await expect(incoming).toBeHidden()

  // 双方 10 秒内都连上
  await expect(callView(a.page)).toHaveAttribute('data-state', 'connected', { timeout: 10_000 })
  await expect(callView(b.page)).toHaveAttribute('data-state', 'connected', { timeout: 10_000 })

  if (process.env.CALL_SHOTS === '1') {
    // 等对方的画面（头像）出来再截
    await a.page.waitForTimeout(1_500)
    await a.page.screenshot({ path: `${SHOTS}/call-connected-desktop.png` })
    await b.page.setViewportSize({ width: 390, height: 844 })
    await expect(callView(b.page)).toHaveAttribute('data-state', 'connected')
    await b.page.waitForTimeout(1_500)
    await b.page.screenshot({ path: `${SHOTS}/call-connected-phone.png` })
    await b.page.setViewportSize({ width: 1280, height: 720 })
  }

  // A 挂断：私聊一方挂了就结束，B 的通话界面也关掉
  await callView(a.page).getByRole('button', { name: '挂断' }).click()
  await expect(callView(a.page)).toHaveCount(0)
  await expect(callView(b.page)).toHaveCount(0, { timeout: 5_000 })

  // 双方聊天里都有一张通话记录卡片
  for (const page of [a.page, b.page]) {
    await expect(page.locator('.call-card', { hasText: '语音通话 · 不到 1 分钟' })).toBeVisible()
  }

  await a.context.close()
  await b.context.close()
})

test('decline shows no answer for the caller', async ({ browser, request }) => {
  const { a, b, nameA } = await twoPeopleInADm(browser, request)

  await a.page.getByRole('button', { name: '语音通话' }).first().click()
  await expect(callView(a.page)).toBeVisible()
  const incoming = b.page.locator('.incoming-call')
  await expect(incoming).toContainText(`${nameA} 来电`)
  await incoming.getByRole('button', { name: '拒绝' }).click()

  // B 拒绝：A 的通话界面关掉，A 看到「对方已拒绝」，B 看到「未接来电」
  await expect(incoming).toBeHidden()
  await expect(callView(a.page)).toHaveCount(0, { timeout: 5_000 })
  await expect(a.page.locator('.call-card', { hasText: '对方已拒绝' })).toBeVisible()
  await expect(b.page.locator('.call-card', { hasText: '未接来电' })).toBeVisible()

  await a.context.close()
  await b.context.close()
})
