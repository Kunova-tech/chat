import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 在同事的资料卡里「建群聊」（像 WhatsApp）：他已经选好，再选一个人就建好小群，直接进去

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

test('new group from a profile card: the colleague is already picked, one more makes a group', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const nameC = `丙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const userC = await newEmployee(request, nameC)

  const a = await newDevice(browser)
  await a.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(a.page, userA.email, userA.password)
  await startChatThroughUi(a.page, [userB.email])

  // 私聊顶部点名字打开乙的资料卡，按钮一行：关闭 / 建群聊 / 语音通话
  await a.page.locator('.convo-title-button').click()
  const card = a.page.getByRole('dialog', { name: '资料' })
  await expect(card.getByRole('button', { name: '建群聊' })).toBeVisible()
  await shot(a.page, 'group-from-card-desktop')
  await card.getByRole('button', { name: '建群聊' }).click()

  // 选人弹窗：乙已经选好，只有他一个人时还建不了
  const picker = a.page.getByRole('dialog', { name: `和 ${nameB} 建群聊` })
  await expect(picker.getByRole('list', { name: '已选 1 人' })).toContainText(nameB)
  await expect(picker.getByRole('button', { name: '建群', exact: true })).toBeDisabled()
  await picker.getByLabel('搜索同事').fill(userC.email)
  await picker.getByRole('button', { name: new RegExp(nameC) }).click()
  await shot(a.page, 'group-from-card-picker')
  await picker.getByRole('button', { name: '建群', exact: true }).click()

  // 进了新群：顶部是三个人
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  await expect(a.page.locator('.convo-title-button')).toContainText(nameB)
  await expect(a.page.locator('.convo-title-button')).toContainText(nameC)
  await shot(a.page, 'group-from-card-created')

  // 手机宽度：资料卡四个按钮放得下（换行也不挤出弹窗），选人弹窗正常
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const p = await phone.newPage()
  await signInThroughUi(p, userA.email, userA.password)
  // 和乙的私聊（新群的名字里也有乙，要排除带丙的那个）
  await p.locator('.convo-item', { hasText: nameB, hasNotText: nameC }).click()
  await p.locator('.convo-title-button').click()
  const mobileCard = p.getByRole('dialog', { name: '资料' })
  await expect(mobileCard.getByRole('button', { name: '建群聊' })).toBeVisible()
  const overflows = await mobileCard.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  expect(overflows).toBe(false)
  await shot(p, 'group-from-card-mobile')
  await mobileCard.getByRole('button', { name: '建群聊' }).click()
  await expect(p.getByRole('dialog', { name: `和 ${nameB} 建群聊` })).toBeVisible()
  await shot(p, 'group-from-card-mobile-picker')
  await p.getByRole('button', { name: '取消' }).click()

  // 在群里点成员打开的卡：多一个「发消息」，四个按钮也不挤出弹窗
  // 手机上开着聊天时看不到列表，先回到「聊天」
  await p.goto('/chat')
  await p.locator('.convo-item', { hasText: nameC }).click()
  await p.locator('.convo-title-button').click()
  const info = p.getByRole('dialog', { name: '群信息' })
  // 群主看到每个人旁边还有「管理 乙」，点的是名字本身
  await info.getByRole('button', { name: nameB, exact: true }).click()
  const memberCard = p.getByRole('dialog', { name: '资料' })
  await expect(memberCard.getByRole('button', { name: '发消息' })).toBeVisible()
  await expect(memberCard.getByRole('button', { name: '建群聊' })).toBeVisible()
  expect(await memberCard.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false)
  await shot(p, 'group-from-card-mobile-member')
  await phone.close()
})
