import { expect, test, type Page } from '@playwright/test'
import { adminCreatesTeam, newDevice, newEmployee, signInThroughUi } from './helpers'

// 频道像 Teams：负责人建频道、选人；没被选的人看不到它；负责人在「频道成员」里移人，最后删掉频道

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

test('a leader makes a private channel for some people, removes one, then deletes it', async ({ browser, request }) => {
  const stamp = Date.now()
  const leader = await newEmployee(request, `私密负责人 ${stamp}`)
  const picked = await newEmployee(request, `被选的人 ${stamp}`)
  const other = await newEmployee(request, `没被选 ${stamp}`)
  const teamName = `私密组 ${stamp}`
  const teamId = await adminCreatesTeam(teamName, [leader.id, picked.id, other.id], [leader.id])
  const channelName = `项目 ${stamp}`

  // 负责人：⋯ → 新建频道 → 下一步 → 选一个人 → 创建
  const lead = await newDevice(browser)
  await signInThroughUi(lead.page, leader.email, leader.password)
  await lead.page.goto(`/t/${teamId}`)
  await lead.page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await expect(lead.page.getByRole('menuitem', { name: '浏览频道' })).toHaveCount(0)
  await lead.page.getByRole('menuitem', { name: '新建频道' }).click()
  const form = lead.page.getByRole('dialog', { name: '新建频道' })
  await form.getByLabel('频道名').fill(channelName)
  await shot(lead.page, 'new-channel')
  await form.getByRole('button', { name: '下一步' }).click()
  const pick = lead.page.getByRole('dialog', { name: `选「${channelName}」的成员` })
  await pick.getByRole('searchbox', { name: '搜索名字' }).fill(`被选的人 ${stamp}`)
  await pick.getByRole('button', { name: new RegExp(`被选的人 ${stamp}`) }).click()
  await shot(lead.page, 'pick-members')
  await pick.getByRole('button', { name: '创建频道' }).click()
  await expect(lead.page.getByRole('heading', { name: channelName, level: 1 })).toBeVisible()

  // 被选的人看得到，没被选的人看不到
  const pickedDevice = await newDevice(browser)
  await signInThroughUi(pickedDevice.page, picked.email, picked.password)
  await pickedDevice.page.goto(`/t/${teamId}`)
  await expect(pickedDevice.page.getByRole('link', { name: new RegExp(channelName) })).toBeVisible()
  const otherDevice = await newDevice(browser)
  await signInThroughUi(otherDevice.page, other.email, other.password)
  await otherDevice.page.goto(`/t/${teamId}`)
  await expect(otherDevice.page.getByRole('link', { name: /综合/ })).toBeVisible()
  await expect(otherDevice.page.getByRole('link', { name: new RegExp(channelName) })).toHaveCount(0)

  // 负责人：顶部人数按钮打开管理频道页（整页），在「成员」里把被选的人移出去；他那边频道马上消失。返回频道
  // 右边的详情面板开着时（窗口宽默认开着）成员就在面板里、人数按钮不显示：先收起面板
  await lead.page.getByRole('button', { name: '详情面板', pressed: true }).click()
  await lead.page.getByRole('button', { name: '频道成员（2）' }).click()
  await expect(lead.page.getByRole('heading', { name: `管理「${channelName}」`, level: 1 })).toBeVisible()
  const members = lead.page.getByRole('region', { name: '成员（2）' })
  await expect(members.getByText('频道主')).toBeVisible()
  // 下面「添加成员」直接列出团队里还没进这个频道的人（没被选的那位），不用点按钮开弹窗
  const add = lead.page.getByRole('region', { name: '添加成员' })
  await expect(add.getByRole('button', { name: `把 没被选 ${stamp} 加进频道` })).toBeVisible()
  await shot(lead.page, 'channel-members')
  await members.getByRole('button', { name: `把 被选的人 ${stamp} 移出频道` }).click()
  await expect(pickedDevice.page.getByRole('link', { name: new RegExp(channelName) })).toHaveCount(0)
  await expect(lead.page.getByRole('region', { name: '成员（1）' })).toBeVisible()
  // 移出去的人马上出现在「添加成员」里
  await expect(add.getByRole('button', { name: `把 被选的人 ${stamp} 加进频道` })).toBeVisible()
  await lead.page.getByRole('link', { name: '返回' }).click()
  await expect(lead.page.getByRole('heading', { name: channelName, level: 1 })).toBeVisible()

  // ⋯ 里是「管理频道」（成员、修改、加人合成一项）和删除频道
  await lead.page.getByRole('button', { name: '更多操作', exact: true }).click()
  await expect(lead.page.getByRole('menuitem', { name: '管理频道' })).toBeVisible()
  await expect(lead.page.getByRole('menuitem', { name: '修改频道' })).toHaveCount(0)
  await shot(lead.page, 'channel-menu')
  const deletedId = new URL(lead.page.url()).pathname.split('/').pop()!
  await lead.page.getByRole('menuitem', { name: '删除频道' }).click()
  const confirm = lead.page.getByRole('dialog', { name: `删除「${channelName}」？` })
  await shot(lead.page, 'delete-channel')
  await confirm.getByRole('button', { name: '删除频道' }).click()
  // 回到团队（团队页会接着打开「综合」），不再停在删掉的频道上
  await expect(lead.page).toHaveURL(new RegExp(`/t/${teamId}`))
  await expect(lead.page).not.toHaveURL(new RegExp(deletedId))
  await expect(lead.page.getByRole('link', { name: new RegExp(channelName) })).toHaveCount(0)

  for (const device of [lead, pickedDevice, otherDevice]) await device.context.close()
})
