import { expect, test, type Page } from '@playwright/test'
import { DEV_ADMIN, devAdminPassword, newDevice, newEmployee, signInThroughUi } from './helpers'

// 团队里加人都在频道里：管理员建团队，在「综合」里拉两个人进团队，把一个人设为负责人；
// 负责人建频道只拉其中一个人，没被拉的人看不到；成员在频道里聊天，但不能新建频道。

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test('the admin adds people in the General channel, the leader makes a channel for one of them', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameL = `负责人 ${stamp}`
  const nameM = `成员 ${stamp}`
  const teamName = `产品部 ${stamp}`
  const userL = await newEmployee(request, nameL)
  const userM = await newEmployee(request, nameM)

  // 管理员在「团队」里点「创建团队」（只填名字），直接进它的「管理团队」：这里没有「添加成员」
  const admin = await newDevice(browser)
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.goto('/teams')
  await admin.page.getByRole('button', { name: '创建团队' }).click()
  const createDialog = admin.page.getByRole('dialog', { name: '新建团队' })
  await createDialog.getByLabel('团队名').fill(teamName)
  await createDialog.getByRole('button', { name: '创建团队' }).click()
  await expect(admin.page.getByRole('heading', { name: teamName, level: 1 })).toBeVisible()
  const teamId = new URL(admin.page.url()).pathname.split('/')[2]
  await expect(admin.page.getByRole('button', { name: '添加成员' })).toHaveCount(0)

  // 进「综合」：频道成员 → 添加成员，从全公司选两个人（他们不在团队，会一起加进来）
  await admin.page.goto(`/t/${teamId}`)
  await admin.page.getByRole('link', { name: /综合/ }).click()
  await admin.page.getByRole('button', { name: /^频道成员（/ }).click()
  const members = admin.page.getByRole('dialog', { name: /^「综合」的成员/ })
  await members.getByRole('button', { name: '添加成员' }).click()
  const add = admin.page.getByRole('dialog', { name: '添加成员' })
  for (const name of [nameL, nameM]) {
    await add.getByLabel('搜索同事（名字或邮箱）').fill(name)
    await add.getByRole('button', { name: new RegExp(`${escape(name)}.*不在团队`) }).click()
  }
  await shot(admin.page, 'add-to-general')
  await add.getByRole('button', { name: '添加 2 人' }).click()
  await expect(add).toBeHidden()

  // 回到管理团队：两个人都在，把一个人设为负责人
  await admin.page.goto(`/t/${teamId}/manage`)
  await expect(admin.page.getByText(nameL)).toBeVisible()
  await expect(admin.page.getByText(nameM)).toBeVisible()
  await admin.page.getByRole('button', { name: new RegExp(`修改 ${escape(nameL)} 的角色`) }).click()
  await admin.page.getByRole('option', { name: /负责人/ }).click()
  await expect(admin.page.locator('.manage-meta')).toContainText('3 位成员 · 2 位负责人')
  await shot(admin.page, 'manage-team')
  // 团队名旁边的铅笔：原地改名，Esc 不改
  await admin.page.getByRole('button', { name: '改团队名' }).click()
  await expect(admin.page.getByLabel('团队名')).toHaveValue(teamName)
  await shot(admin.page, 'rename-team')
  await admin.page.getByLabel('团队名').press('Escape')
  await expect(admin.page.getByRole('heading', { name: teamName, level: 1 })).toBeVisible()
  // 管理后台「所有团队」里能看到负责人和人数（建团队的管理员自己 + 两个人）
  await admin.page.goto('/admin?tab=teams')
  const row = admin.page.getByRole('row', { name: new RegExp(escape(teamName)) })
  await expect(row).toContainText(nameL)
  await expect(row).toContainText('3')

  // 负责人：新建频道 →「下一步」→ 只选成员
  const leader = await newDevice(browser)
  await signInThroughUi(leader.page, userL.email, userL.password)
  await leader.page.getByRole('link', { name: '团队' }).click()
  await leader.page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await leader.page.getByRole('menuitem', { name: '新建频道' }).click()
  const channelDialog = leader.page.getByRole('dialog', { name: '新建频道' })
  await channelDialog.getByLabel('频道名').fill('设计')
  await channelDialog.getByRole('button', { name: '下一步' }).click()
  const pick = leader.page.getByRole('dialog', { name: '选「设计」的成员' })
  await pick.getByLabel('搜索同事（名字或邮箱）').fill(nameM)
  await pick.getByRole('button', { name: new RegExp(escape(nameM)) }).click()
  await pick.getByRole('button', { name: '创建频道' }).click()
  await expect(leader.page.getByRole('heading', { name: '设计', level: 1 })).toBeVisible()

  // 成员：看不到「新建频道」；「设计」已经在左边，点进去发一句话，负责人 2 秒内看到
  const member = await newDevice(browser)
  await signInThroughUi(member.page, userM.email, userM.password)
  await member.page.getByRole('link', { name: '团队' }).click()
  await member.page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await expect(member.page.getByRole('menuitem', { name: '新建频道' })).toHaveCount(0)
  await member.page.keyboard.press('Escape')
  await member.page.getByRole('link', { name: /设计/ }).click()
  await expect(member.page.getByRole('heading', { name: '设计', level: 1 })).toBeVisible()
  const composer = member.page.getByRole('combobox', { name: '发消息到 #设计' })
  await composer.fill('大家好，我来了')
  await composer.press('Enter')
  await expect(leader.page.locator('.msg-scroll .msg', { hasText: '大家好，我来了' })).toBeVisible({ timeout: 2_000 })

  // 管理员没被拉进「设计」：看不到它
  await admin.page.goto(`/t/${teamId}`)
  await expect(admin.page.getByRole('link', { name: /综合/ })).toBeVisible()
  await expect(admin.page.getByRole('link', { name: /设计/ })).toHaveCount(0)

  for (const device of [admin, leader, member]) await device.context.close()
})
