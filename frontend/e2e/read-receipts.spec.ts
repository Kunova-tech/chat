import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 已读回执：私聊「已发送」→「已读」，对方关掉回执后一直是「已发送」，小群「已读 1/2」点开看名单。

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

test('read receipts: dm sent/read, privacy switch, group list', async ({ browser, request }) => {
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
  await shot(a, '1-dm-read')

  // 2. 乙在个人资料里关掉回执，甲再发一条，乙打开看了，甲这条一直是「已发送」
  await b.goto('/profile')
  const sw = b.getByRole('switch', { name: '发送已读回执' })
  await expect(sw).toBeChecked()
  await sw.click()
  await expect(sw).not.toBeChecked()
  await b.reload()
  await expect(b.getByRole('switch', { name: '发送已读回执' })).not.toBeChecked()
  await b.goto('/chat')
  await b.locator('.convo-item', { hasText: nameA }).click()

  const second = `第二条 ${stamp}`
  await send(a, `发消息给 ${nameB}`, second)
  const secondRow = a.locator('.msg', { hasText: second })
  await expect(b.locator('.msg', { hasText: second })).toBeVisible({ timeout: 15_000 })
  await expect(secondRow.getByText('已发送', { exact: true })).toBeVisible()
  await a.waitForTimeout(3000)
  await expect(secondRow.getByText('已发送', { exact: true })).toBeVisible()
  await expect(secondRow.getByText('已读', { exact: true })).toBeHidden()

  // 3. 小群：甲、乙、丙。乙打开 → 甲看到「已读 1/2」，点开：乙在已读、丙在未读
  const c = (await newDevice(browser)).page
  await signInThroughUi(c, userC.email, userC.password)
  // 丙停在个人资料页：/chat 会自动打开最近的聊天，那样新群一出现就被丙读了
  await c.goto('/profile')
  // 乙的回执开关保持关着会让群里也读不出来，先打开
  await b.goto('/profile')
  await b.getByRole('switch', { name: '发送已读回执' }).click()
  await expect(b.getByRole('switch', { name: '发送已读回执' })).toBeChecked()
  await b.goto('/chat')
  // 乙停在和甲的私聊上，不靠 /chat 自动打开最近的聊天
  await b.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.locator('.msg', { hasText: second })).toBeVisible()

  await startChatThroughUi(a, [userB.email, userC.email])
  const groupText = `群消息 ${stamp}`
  await a.getByPlaceholder(/^发消息给/).fill(groupText)
  await a.keyboard.press('Enter')
  const groupRow = a.locator('.msg', { hasText: groupText })
  await expect(groupRow).toBeVisible()
  // 乙在左栏点开这个群（群名是成员名字拼起来的，认甲的名字和丙的名字）
  await b.locator('.convo-item', { hasText: nameC }).click()
  await expect(b.locator('.msg', { hasText: groupText })).toBeVisible({ timeout: 15_000 })

  const count = groupRow.getByRole('button', { name: '已读 1/2' })
  await expect(count).toBeVisible({ timeout: 15_000 })
  await count.click()
  const dialog = a.getByRole('dialog', { name: '谁读了' })
  await expect(dialog.getByRole('list', { name: '已读' }).getByText(nameB)).toBeVisible()
  await expect(dialog.getByRole('list', { name: '未读' }).getByText(nameC)).toBeVisible()
  await shot(a, '2-group-readby')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(dialog).toBeHidden()
})
