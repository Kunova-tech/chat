import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 小群改名和资料卡：任何成员点标题改群名，所有人看到新名字和系统消息；从群信息点成员进资料卡，再发消息

test('rename a group and open a member profile card', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const nameC = `丙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const userC = await newEmployee(request, nameC)

  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)

  // 甲建 甲+乙+丙 的小群，发一条消息
  await startChatThroughUi(a.page, [userB.email, userC.email])
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  const composer = a.page.getByRole('combobox', { name: /^发消息给/ })
  await composer.fill('大家好')
  await composer.press('Enter')
  await expect(a.page.locator('.msg-scroll .msg', { hasText: '大家好' })).toBeVisible()

  // 乙打开小群（没起名，标题是成员名字连起来），点标题改名
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  await b.page.locator('.convo-title-button').click()
  // 群信息是整页（/chat/c/:id/info），存好留在页上，大图标下面的群名跟着变；左上角返回回到聊天
  await expect(b.page).toHaveURL(/\/chat\/c\/[^/]+\/info$/)
  const info = b.page.locator('.group-info-page')
  await info.getByLabel('群名').fill('项目组')
  await info.getByRole('button', { name: '保存' }).click()
  await expect(info.getByRole('button', { name: '保存' })).toBeDisabled()
  await expect(info.getByRole('heading', { name: '项目组', level: 2 })).toBeVisible()
  await info.getByRole('link', { name: '返回' }).click()
  await expect(info).toBeHidden()
  await expect(b.page.getByRole('heading', { name: '项目组', level: 1 })).toBeVisible()
  await expect(b.page.locator('.msg-system', { hasText: '你 把群名改成了 项目组' })).toBeVisible()

  // 甲的标题、左栏、聊天里的系统消息都变了
  await expect(a.page.getByRole('heading', { name: '项目组', level: 1 })).toBeVisible()
  await expect(a.page.locator('.convo-item', { hasText: '项目组' })).toBeVisible()
  await expect(a.page.locator('.msg-system', { hasText: `${nameB} 把群名改成了 项目组` })).toBeVisible()

  // 甲点标题 → 群信息里点丙 → 资料卡「发消息」→ 进入和丙的私聊
  await a.page.locator('.convo-title-button').click()
  const infoA = a.page.locator('.group-info-page')
  await infoA.getByRole('button', { name: nameC, exact: true }).click()
  const card = a.page.getByRole('dialog', { name: '资料' })
  await expect(card).toContainText(userC.email)
  await card.getByRole('button', { name: '发消息' }).click()
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  await expect(a.page.getByRole('heading', { name: nameC, level: 1 })).toBeVisible()

  // 私聊里点标题，看到丙的资料卡和邮箱
  await a.page.locator('.convo-title-button').click()
  await expect(a.page.getByRole('dialog', { name: '资料' })).toContainText(userC.email)

  for (const device of [a, b]) await device.context.close()
})
