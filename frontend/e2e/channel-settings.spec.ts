import { expect, test } from '@playwright/test'
import { adminAddsTeamMembers, adminCreatesTeam, api, newDevice, newEmployee, signInThroughUi } from './helpers'

// 频道设置：负责人改名、写说明、打开公告模式；成员看到新标题、说明、系统消息，没有输入框；管理员加人后成员看到「加入了团队」

test('leader edits channel settings, member sees them, announcement mode hides the composer', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameL = `负责人 ${stamp}`
  const nameM = `成员 ${stamp}`
  const nameN = `新人 ${stamp}`
  const userL = await newEmployee(request, nameL)
  const userM = await newEmployee(request, nameM)
  const userN = await newEmployee(request, nameN)
  const teamId = await adminCreatesTeam(`频道设置 ${stamp}`, [userL.id, userM.id], [userL.id])

  const l = await newDevice(browser)
  await signInThroughUi(l.page, userL.email, userL.password)
  const m = await newDevice(browser)
  await signInThroughUi(m.page, userM.email, userM.password)

  const conversations = await api<{ id: string; isDefault: boolean }[]>(l.page, 'GET', `/api/teams/${teamId}/conversations`)
  const channelUrl = `/t/${teamId}/c/${conversations.find((x) => x.isDefault)!.id}`
  await l.page.goto(channelUrl)
  await m.page.goto(channelUrl)
  await expect(m.page.getByRole('heading', { name: '综合', level: 1 })).toBeVisible()
  // 成员有输入框
  await expect(m.page.getByRole('combobox', { name: /^发消息到/ })).toBeVisible()

  // 负责人：点标题 → 管理频道的「设置」页 → 改名、写说明、保存（改名后弹窗标题跟着变，按开头找）
  await l.page.locator('.convo-title-button').click()
  const info = l.page.getByRole('dialog', { name: /^管理「/ })
  await expect(info.getByRole('tab', { name: '设置' })).toHaveAttribute('aria-selected', 'true')
  await info.getByLabel('频道名').fill('IT 大群')
  await info.getByLabel('频道说明').fill('网络和设备的事都在这里')
  await info.getByRole('button', { name: '保存' }).click()
  await expect(info).toBeHidden()
  await expect(l.page.getByRole('heading', { name: 'IT 大群', level: 1 })).toBeVisible()

  // 再打开，拨公告模式（马上生效，不用保存）
  await l.page.locator('.convo-title-button').click()
  await info.getByRole('switch', { name: /只有负责人能发消息/ }).click()
  await expect(info.getByRole('switch', { name: /只有负责人能发消息/ })).toBeChecked()
  await info.getByRole('button', { name: '关闭' }).click()
  await expect(info).toBeHidden()

  // 成员那边：标题、说明、系统消息、没有输入框
  await expect(m.page.getByRole('heading', { name: 'IT 大群', level: 1 })).toBeVisible()
  await expect(m.page.locator('.convo-sub')).toHaveText('网络和设备的事都在这里')
  await expect(m.page.locator('.msg-system', { hasText: `${nameL} 把频道名改成了 IT 大群` })).toBeVisible()
  await expect(m.page.locator('.msg-system', { hasText: `${nameL} 修改了频道说明` })).toBeVisible()
  await expect(m.page.locator('.msg-system', { hasText: `${nameL} 打开了公告模式` })).toBeVisible()
  await expect(m.page.getByText('只有负责人能在这里发消息')).toBeVisible()
  await expect(m.page.getByRole('combobox', { name: /^发消息到/ })).toHaveCount(0)

  // 负责人自己还有输入框
  await expect(l.page.getByRole('combobox', { name: /^发消息到/ })).toBeVisible()

  // 管理员再加一个人：成员看到「新人 加入了团队」
  await adminAddsTeamMembers(teamId, [userN.id])
  await expect(m.page.locator('.msg-system', { hasText: `${nameN} 加入了团队` })).toBeVisible()

  for (const device of [l, m]) await device.context.close()
})
