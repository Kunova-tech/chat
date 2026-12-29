import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 已读回执：私聊「已发送」→「已读」（打开会话就算读了），消息菜单里的「已读 n/m」，小群「已读 1/2」点开看名单。没有开关。

test.use({ viewport: { width: 1280, height: 800 } })

const send = async (page: Page, placeholder: string, text: string) => {
  await page.getByPlaceholder(placeholder).fill(text)
  await page.keyboard.press('Enter')
  await expect(page.locator('.msg', { hasText: text })).toBeVisible()
}

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

test('read receipts: dm sent/read, read n/m in the menu, group list', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const nameC = `丙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const userC = await newEmployee(request, nameC)

  const a = (await newDevice(browser)).page
  const b = (await newDevice(browser)).page
  await signInThroughUi(a, userA.email, userA.password)
  await signInThroughUi(b, userB.email, userB.password)

  // 1. 私聊：甲发一条，乙还没打开，是「已发送」；乙打开后甲看到「已读」
  await startChatThroughUi(a, [userB.email])
  const first = `第一条 ${stamp}`
  await send(a, `发消息给 ${nameB}`, first)
  const firstRow = a.locator('.msg', { hasText: first })
  await expect(firstRow.getByText('已发送', { exact: true })).toBeVisible()
  await b.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.locator('.msg', { hasText: first })).toBeVisible()
  await expect(firstRow.getByText('已读', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(firstRow.getByText('已发送', { exact: true })).toBeHidden()
  // 后面写着几点读的
  await expect(firstRow.locator('.msg-receipt time')).toHaveText(/^\d{2}:\d{2}$/)
  await shot(a, '1-dm-read')

  // 2. 乙开着这个私聊、往上翻着看旧消息，甲再发一条：打开着会话就算读了（不用滚到底）
  await b.locator('.msg-scroll').evaluate((el) => (el.scrollTop = 0))
  const second = `第二条 ${stamp}`
  await send(a, `发消息给 ${nameB}`, second)
  const secondRow = a.locator('.msg', { hasText: second })
  await expect(secondRow.getByText('已读', { exact: true })).toBeVisible({ timeout: 15_000 })

  // 3. 像 Teams：旧的那条在「更多」菜单里也有「已读 1/1」，点开是名单
  await firstRow.locator('.msg-body').hover()
  await firstRow.getByRole('button', { name: '更多' }).click()
  await a.getByRole('menuitem', { name: '已读 1/1' }).click()
  const dmDialog = a.getByRole('dialog', { name: '全部已读' })
  await expect(dmDialog.getByRole('list', { name: '已读' }).getByText(nameB)).toBeVisible()
  await dmDialog.getByRole('button', { name: '关闭' }).click()
  await expect(dmDialog).toBeHidden()

  // 4. 小群：甲、乙、丙。乙打开 → 甲看到「已读 1/2」，点开：乙在已读、丙在未读
  const c = (await newDevice(browser)).page
  await signInThroughUi(c, userC.email, userC.password)
  // 丙停在个人资料页：/chat 会自动打开最近的聊天，那样新群一出现就被丙读了
  await c.goto('/profile')

  await startChatThroughUi(a, [userB.email, userC.email])
  const groupText = `群消息 ${stamp}`
  // 等群打开了再打字：太快会打进刚才那个私聊的输入框
  await a.getByPlaceholder(new RegExp(`^发消息给.*${nameC}`)).fill(groupText)
  await a.keyboard.press('Enter')
  const groupRow = a.locator('.msg', { hasText: groupText })
  await expect(groupRow).toBeVisible()
  // 乙在左栏点开这个群（群名是成员名字拼起来的，认甲的名字和丙的名字）
  await b.locator('.convo-item', { hasText: nameC }).click()
  await expect(b.locator('.msg', { hasText: groupText })).toBeVisible({ timeout: 15_000 })

  const count = groupRow.getByRole('button', { name: '已读 1/2' })
  await expect(count).toBeVisible({ timeout: 15_000 })
  await count.click()
  const dialog = a.getByRole('dialog', { name: '已读 1/2' })
  await expect(dialog.getByRole('list', { name: '已读' }).getByText(nameB)).toBeVisible()
  await expect(dialog.locator('.readby-person', { hasText: nameB }).locator('time')).toHaveText(/^\d{2}:\d{2}$/)
  await shot(a, '2-group-readby')
  // 「已读 / 未读」是分段按钮：圆点藏起来了，点的是字
  await dialog.locator('.readby-tabs label', { hasText: '未读' }).click()
  await expect(dialog.getByRole('list', { name: '未读' }).getByText(nameC)).toBeVisible()
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(dialog).toBeHidden()
})
