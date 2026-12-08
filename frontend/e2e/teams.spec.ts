import { expect, test } from '@playwright/test'
import { DEV_ADMIN, devAdminPassword, newDevice, newEmployee, signInThroughUi } from './helpers'

// 团队由公司管理员管：管理员建团队、加人、指定负责人；负责人建频道；成员进频道聊天，但不能新建频道。

test('the admin builds a team, the leader makes a channel, a member chats in it', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameL = `负责人 ${stamp}`
  const nameM = `成员 ${stamp}`
  const teamName = `产品部 ${stamp}`
  const userL = await newEmployee(request, nameL)
  const userM = await newEmployee(request, nameM)

  // 管理员在「团队」里点「创建团队」（只填名字），直接进它的「管理团队 → 成员」加两个人，再把一个人设为负责人
  const admin = await newDevice(browser)
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.goto('/teams')
  await admin.page.getByRole('button', { name: '创建团队' }).click()
  const createDialog = admin.page.getByRole('dialog', { name: '新建团队' })
  await createDialog.getByLabel('团队名').fill(teamName)
  await createDialog.getByRole('button', { name: '创建团队' }).click()
  await expect(admin.page.getByRole('heading', { name: `管理团队：${teamName}`, level: 1 })).toBeVisible()
  // 建团队的管理员自动是负责人：新团队马上出现在自己左边的「团队」里
  await expect(admin.page.getByRole('button', { name: `「${teamName}」的更多操作` })).toBeVisible()
  await admin.page.getByRole('button', { name: '添加成员' }).click()
  const addDialog = admin.page.getByRole('dialog', { name: `往「${teamName}」里加人` })
  for (const user of [userL, userM]) {
    await addDialog.getByLabel('搜索同事').fill(user.email)
    await addDialog.getByRole('button', { name: new RegExp(user.email.replace(/[.+]/g, '\\$&')) }).click()
  }
  await addDialog.getByRole('button', { name: '添加 2 人' }).click()
  await expect(addDialog).toBeHidden()
  await expect(admin.page.getByText(nameL)).toBeVisible()
  await expect(admin.page.getByText(nameM)).toBeVisible()
  await admin.page.getByRole('button', { name: new RegExp(`修改 ${nameL} 的角色`) }).click()
  await admin.page.getByRole('option', { name: /负责人/ }).click()
  // 管理后台「所有团队」里能看到负责人和人数，点「管理」回到这个团队的管理页
  await admin.page.goto('/admin?tab=teams')
  const row = admin.page.getByRole('row', { name: new RegExp(teamName) })
  await expect(row).toContainText(nameL)
  // 人数：建团队的管理员自己 + 两个人
  await expect(row).toContainText('3')
  await row.getByRole('link', { name: '管理' }).click()
  await expect(admin.page.getByRole('heading', { name: `管理团队：${teamName}`, level: 1 })).toBeVisible()

  // 负责人：打开「团队」，团队名右边 ⋯ 里有「新建频道」，建一个公开频道
  const leader = await newDevice(browser)
  await signInThroughUi(leader.page, userL.email, userL.password)
  await leader.page.getByRole('link', { name: '团队' }).click()
  await leader.page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await leader.page.getByRole('menuitem', { name: '新建频道' }).click()
  const channelDialog = leader.page.getByRole('dialog', { name: '新建频道' })
  await channelDialog.getByLabel('频道名').fill('设计')
  await channelDialog.getByRole('button', { name: '创建频道' }).click()
  await expect(leader.page.getByRole('heading', { name: '设计', level: 1 })).toBeVisible()

  // 成员：看不到「新建频道」；从「浏览频道」加入「设计」，发一句话，负责人 2 秒内看到
  const member = await newDevice(browser)
  await signInThroughUi(member.page, userM.email, userM.password)
  await member.page.getByRole('link', { name: '团队' }).click()
  await member.page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await expect(member.page.getByRole('menuitem', { name: '浏览频道' })).toBeVisible()
  await expect(member.page.getByRole('menuitem', { name: '新建频道' })).toHaveCount(0)
  await member.page.getByRole('menuitem', { name: '浏览频道' }).click()
  const browseDialog = member.page.getByRole('dialog', { name: '浏览频道' })
  await browseDialog.getByRole('button', { name: '加入' }).first().click()
  await expect(member.page.getByRole('heading', { name: '设计', level: 1 })).toBeVisible()
  const composer = member.page.getByRole('combobox', { name: '发消息到 #设计' })
  await composer.fill('大家好，我来了')
  await composer.press('Enter')
  await expect(leader.page.locator('.msg-scroll .msg', { hasText: '大家好，我来了' })).toBeVisible({ timeout: 2_000 })

  for (const device of [admin, leader, member]) await device.context.close()
})
