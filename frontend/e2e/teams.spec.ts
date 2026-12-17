import { expect, test, type Page } from '@playwright/test'
import { DEV_ADMIN, devAdminPassword, newDevice, newEmployee, signInThroughUi } from './helpers'

// 管理员建团队，在「管理团队」里加一个人、在「综合」的「管理频道」里再拉一个人，把一个人设为负责人；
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

  // 管理员在「团队」里点「创建团队」（只填名字），直接进它的「管理团队」（电脑上是管理后台的「团队」页，选中它）
  const admin = await newDevice(browser)
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.goto('/teams')
  await admin.page.getByRole('button', { name: '创建团队' }).click()
  const createDialog = admin.page.getByRole('dialog', { name: '新建团队' })
  await createDialog.getByLabel('团队名').fill(teamName)
  await createDialog.getByRole('button', { name: '创建团队' }).click()
  await admin.page.waitForURL(/\/admin\?tab=teams&team=/)
  await expect(admin.page.getByRole('heading', { name: teamName, level: 2 })).toBeVisible()
  const teamId = new URL(admin.page.url()).searchParams.get('team')!

  // 管理团队页的「添加成员」：从全公司选两个人进团队
  await admin.page.getByRole('button', { name: '添加成员' }).click()
  const addToTeam = admin.page.getByRole('dialog', { name: `添加成员到「${teamName}」` })
  // 选了一个人：搜索词清掉、光标留在框里，选的人变成框里的小标签，直接接着搜下一个
  const teamSearch = addToTeam.getByLabel('搜索同事（名字或邮箱）')
  const teamResults = addToTeam.getByRole('list', { name: '搜索名字' })
  await teamSearch.fill(nameL)
  await teamResults.getByRole('button', { name: new RegExp(escape(nameL)) }).click()
  await expect(teamSearch).toHaveValue('')
  await expect(teamSearch).toBeFocused()
  await admin.page.keyboard.type(nameM)
  await teamResults.getByRole('button', { name: new RegExp(escape(nameM)) }).click()
  await expect(teamSearch).toHaveValue('')
  await expect(addToTeam.getByRole('button', { name: `不选 ${nameL}` })).toBeVisible()
  await expect(addToTeam.getByRole('button', { name: `不选 ${nameM}` })).toBeVisible()
  await shot(admin.page, 'add-to-team')
  await addToTeam.getByRole('button', { name: '添加 2 人' }).click()
  await expect(addToTeam).toBeHidden()
  // 右边是选中团队的管理内容（名单里也可能出现名字，所以只在这一块里找）
  const detail = admin.page.getByRole('region', { name: teamName })
  await expect(detail.getByText(nameL)).toBeVisible()

  // 进「综合」：⋯ → 管理频道。普通成员不会自动进「综合」，只有建团队的管理员（负责人）在里面；
  // 「添加成员」只列团队里还没进来的人，团队外的同事搜也搜不到
  // 管理员在很多团队的「综合」里（左栏有好几个），按这个团队的 id 找到它的「综合」直接打开
  const channels = (await (await admin.page.request.get(`/api/teams/${teamId}/conversations`)).json()) as { id: string; isDefault: boolean }[]
  const generalId = channels.find((c) => c.isDefault)!.id
  await admin.page.goto(`/t/${teamId}/c/${generalId}`)
  await expect(admin.page.getByRole('heading', { name: '综合', level: 1 })).toBeVisible()
  await admin.page.getByRole('button', { name: '更多操作', exact: true }).click()
  await admin.page.getByRole('menuitem', { name: '管理频道' }).click()
  await expect(admin.page.getByRole('heading', { name: '管理「综合」', level: 1 })).toBeVisible()
  const members = admin.page.getByRole('region', { name: /^成员（/ })
  const add = admin.page.getByRole('region', { name: '添加成员' })
  await expect(admin.page.getByRole('region', { name: '成员（1）' })).toBeVisible()
  await expect(add.getByRole('button', { name: `把 ${nameL} 加进频道` })).toBeVisible()
  await expect(add.getByRole('button', { name: `把 ${nameM} 加进频道` })).toBeVisible()
  await add.getByLabel('搜索名字', { exact: true }).fill('不在团队的人')
  await expect(add.getByRole('button')).toHaveCount(0)
  await add.getByLabel('搜索名字', { exact: true }).fill('')
  await shot(admin.page, 'add-to-general')
  await add.getByRole('button', { name: `把 ${nameM} 加进频道` }).click()
  await expect(members.getByText(nameM)).toBeVisible()
  await expect(add.getByRole('button', { name: `把 ${nameM} 加进频道` })).toHaveCount(0)
  await shot(admin.page, 'manage-channel')
  // 在「综合」里移除只是移出这个频道：不用确认，他还在团队里，下面「添加成员」里能再加回来
  await members.getByRole('button', { name: `把 ${nameM} 移出频道` }).click()
  await expect(members.getByText(nameM)).toHaveCount(0)
  await expect(admin.page.getByRole('dialog')).toHaveCount(0)
  await add.getByRole('button', { name: `把 ${nameM} 加进频道` }).click()
  await expect(members.getByText(nameM)).toBeVisible()

  // 回到管理团队：两个人都在，把一个人设为负责人
  await admin.page.goto(`/t/${teamId}/manage`)
  await expect(detail.getByText(nameL)).toBeVisible()
  await expect(detail.getByText(nameM)).toBeVisible()
  await admin.page.getByRole('button', { name: new RegExp(`修改 ${escape(nameL)} 的角色`) }).click()
  await admin.page.getByRole('option', { name: /负责人/ }).click()
  await expect(admin.page.locator('.manage-meta')).toContainText('3 位成员 · 2 位负责人')
  await shot(admin.page, 'manage-team')
  // 团队名旁边的铅笔：原地改名，Esc 不改
  await admin.page.getByRole('button', { name: '改团队名' }).click()
  await expect(admin.page.getByLabel('团队名')).toHaveValue(teamName)
  await shot(admin.page, 'rename-team')
  await admin.page.getByLabel('团队名').press('Escape')
  await expect(admin.page.getByRole('heading', { name: teamName, level: 2 })).toBeVisible()
  // 点团队方块换图标（logo）：选一张图，裁好保存，方块和左栏都换成图片
  const logo = await admin.page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 200
    const g = canvas.getContext('2d')!
    g.fillStyle = '#f59e0b'
    g.fillRect(0, 0, 320, 200)
    g.fillStyle = '#1e293b'
    g.font = 'bold 120px sans-serif'
    g.fillText('K', 110, 150)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await admin.page.getByLabel('选团队图标的图片').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(logo, 'base64') })
  const cropDialog = admin.page.getByRole('dialog', { name: '调整团队图标' })
  await cropDialog.getByRole('button', { name: '保存' }).click()
  await expect(cropDialog).toBeHidden()
  await expect(admin.page.locator('.manage-tile img')).toHaveAttribute('src', new RegExp(`/api/teams/${teamId}/icon/`))
  await shot(admin.page, 'team-logo')

  // 管理后台「所有团队」里能看到负责人和人数（建团队的管理员自己 + 两个人）
  await admin.page.goto('/admin?tab=teams')
  await admin.page.getByRole('searchbox', { name: '按团队名搜索' }).fill(teamName)
  const row = admin.page.getByRole('region', { name: '团队名单' }).getByRole('button', { name: new RegExp(escape(teamName)) })
  await expect(row).toContainText(nameL)
  await expect(row).toContainText('3 位成员')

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
  await pick.getByRole('searchbox', { name: '搜索名字' }).fill(nameM)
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
  // 管理员在好几个团队里，每个都有「综合」：只看这个团队那一块
  const adminTeam = admin.page.getByRole('region', { name: teamName })
  await expect(adminTeam.getByRole('link', { name: /综合/ })).toBeVisible()
  await expect(adminTeam.getByRole('link', { name: /设计/ })).toHaveCount(0)

  for (const device of [admin, leader, member]) await device.context.close()
})
