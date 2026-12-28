import { expect, test, type Locator, type Page } from '@playwright/test'
import { adminCreatesTeam, newDevice, newEmployee, orderSaved, signInThroughUi } from './helpers'

// 频道下面的话题：负责人在频道里开话题（带表情图标），左栏话题挂在频道下面；
// 频道里的成员看到话题和未读，进去聊天；负责人关闭话题后成员不能再发言。

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

/** 用鼠标分步拖到目标的上边（先动超过 5px 才会启动拖动；目标在拿起以后再量） */
async function dragAbove(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!
  const x = a.x + a.width / 2
  await page.mouse.move(x, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, a.y + a.height / 2 - 8, { steps: 3 })
  await page.waitForTimeout(100)
  const b = (await to.boundingBox())!
  await page.mouse.move(x, b.y + 3, { steps: 15 })
  await orderSaved(page, () => page.mouse.up())
}

/** 画一张带字母的方块 PNG（base64），当上传的图标 */
const pngOf = (page: Page, color: string, letter: string) =>
  page.evaluate(
    ([fill, text]) => {
      const canvas = document.createElement('canvas')
      canvas.width = 200
      canvas.height = 200
      const g = canvas.getContext('2d')!
      g.fillStyle = fill
      g.fillRect(0, 0, 200, 200)
      g.fillStyle = '#fff'
      g.font = 'bold 120px sans-serif'
      g.fillText(text, 60, 145)
      return canvas.toDataURL('image/png').split(',')[1]
    },
    [color, letter],
  )

test('topics are branches of a channel: open, chat, see unread, close', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameL = `话题负责人 ${stamp}`
  const nameM = `话题成员 ${stamp}`
  const teamName = `话题组 ${stamp}`
  const userL = await newEmployee(request, nameL)
  const userM = await newEmployee(request, nameM)
  const teamId = await adminCreatesTeam(teamName, [userL.id, userM.id], [userL.id])
  const otherTeam = `另一组 ${stamp}`
  await adminCreatesTeam(otherTeam, [userL.id], [])

  // 负责人建频道 AIOS，拉上成员
  const leader = await newDevice(browser)
  await signInThroughUi(leader.page, userL.email, userL.password)
  await leader.page.goto(`/t/${teamId}`)
  await leader.page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await leader.page.getByRole('menuitem', { name: '新建频道' }).click()
  const channelDialog = leader.page.getByRole('dialog', { name: '新建频道' })
  await channelDialog.getByLabel('频道名').fill('AIOS')
  // 名字左边的图标按钮：搜一个表情当频道图标
  await channelDialog.getByRole('button', { name: '频道图标' }).click()
  await expect(channelDialog.getByRole('button', { name: '上传图片' })).toBeVisible()
  await channelDialog.getByRole('searchbox').fill('rocket')
  // 表情是用到时才加载的：等搜到了再回车
  await expect(channelDialog.getByRole('region', { name: '搜索结果' }).getByRole('button', { name: '🚀', exact: true })).toBeVisible()
  await channelDialog.getByRole('searchbox').press('Enter')
  await expect(channelDialog.getByRole('button', { name: '频道图标' }).locator('img')).toHaveAttribute('alt', '🚀')
  await channelDialog.getByRole('button', { name: '下一步' }).click()
  const pick = leader.page.getByRole('dialog', { name: '选「AIOS」的成员' })
  await pick.getByRole('searchbox', { name: '搜索名字' }).fill(nameM)
  await pick.getByRole('button', { name: new RegExp(nameM) }).click()
  await pick.getByRole('button', { name: '创建频道' }).click()
  await expect(leader.page.getByRole('heading', { name: 'AIOS', level: 1 })).toBeVisible()
  const aiosLink = leader.page.locator('.team-channels').getByRole('link', { name: /^AIOS/ })
  await expect(aiosLink.locator('.convo-icon img')).toHaveAttribute('alt', '🚀')

  // 管理频道页：点最上面的大图标 →「上传图片」，裁好以后左栏、顶部都换成图片
  const pictureFile = { name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(await pngOf(leader.page, '#0ea5e9', 'A'), 'base64') }
  await leader.page.getByRole('button', { name: '更多操作', exact: true }).click()
  await leader.page.getByRole('menuitem', { name: '管理频道' }).click()
  await leader.page.getByRole('button', { name: '频道图标' }).click()
  await expect(leader.page.getByRole('menuitem', { name: '选表情' })).toBeVisible()
  await leader.page.getByRole('menuitem', { name: '上传图片' }).click()
  await leader.page.getByLabel('选一张图片当图标').setInputFiles(pictureFile)
  const crop = leader.page.getByRole('dialog', { name: '调整图标' })
  await crop.getByRole('button', { name: '用这张' }).click()
  await expect(crop).toBeHidden()
  await expect(leader.page.locator('.channel-hero-icon img.channel-pic')).toHaveAttribute('src', /icon[/]/)
  await expect(aiosLink.locator('.convo-icon img.channel-pic')).toHaveAttribute('src', /icon[/]/)
  await shot(leader.page, 'channel-icon-manage')
  await leader.page.getByRole('link', { name: '返回' }).click()
  await expect(leader.page.locator('.convo-head-icon img.channel-pic')).toBeVisible()

  // 频道顶部的 ⋯ →「新话题」：起名字、搜一个表情当图标
  await leader.page.getByRole('button', { name: '更多操作', exact: true }).click()
  await leader.page.getByRole('menuitem', { name: '新话题' }).click()
  const topicDialog = leader.page.getByRole('dialog', { name: '在 # AIOS 里新建话题' })
  await topicDialog.getByLabel('话题名').fill('需求讨论')
  // 填了一半误点到弹窗外面：不关，填的还在
  await leader.page.mouse.click(5, 5)
  await expect(topicDialog.getByLabel('话题名')).toHaveValue('需求讨论')
  await topicDialog.getByRole('button', { name: '选话题图标' }).click()
  const search = topicDialog.getByRole('searchbox')
  await search.fill('bulb')
  await search.press('Enter')
  await expect(topicDialog.getByRole('button', { name: '选话题图标' }).locator('img, span')).toBeVisible()
  // 选了以后还能换：再打开面板，面板有固定高度（弹窗不会被全套表情撑得很长），点底部分类跳过去选别的
  await topicDialog.getByRole('button', { name: '选话题图标' }).click()
  expect(await topicDialog.evaluate((d) => d.scrollHeight)).toBeLessThan(900)
  await shot(leader.page, 'topic-icon-panel')
  await topicDialog.getByRole('toolbar', { name: '表情分类' }).getByRole('button', { name: '动物和自然' }).click()
  await topicDialog.getByRole('region', { name: '动物和自然' }).getByRole('button').nth(5).click()
  await expect(topicDialog.getByRole('region', { name: '最近用过' })).toHaveCount(0)
  // 按钮上真的换成了新表情的图（不是还显示旧的那张）
  const picked = topicDialog.getByRole('button', { name: '选话题图标' }).locator('img')
  await expect(picked).toHaveAttribute('alt', '🐕')
  await expect.poll(() => picked.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  await shot(leader.page, 'topic-new')
  await topicDialog.getByRole('button', { name: '新建话题' }).click()

  // 进了话题：顶上只有话题名（没有所属频道那一行），输入框写着「# AIOS › 需求讨论」
  await expect(leader.page.getByRole('heading', { name: '需求讨论', level: 1 })).toBeVisible()
  await expect(leader.page.locator('.convo-head').getByText('AIOS')).toHaveCount(0)
  await expect(leader.page.getByText('这是 # AIOS 频道里的一个话题')).toBeVisible()
  const composer = leader.page.getByRole('combobox', { name: '发消息到 #AIOS › 需求讨论' })
  await composer.fill('登录页再改一下')
  await composer.press('Enter')
  await expect(leader.page.locator('.msg-scroll .msg', { hasText: '登录页再改一下' })).toBeVisible()

  // 左栏：话题挂在 AIOS 下面（下面没有「新话题」一行）；鼠标移到 AIOS 上点 ⋯ →「新话题」再开一个
  const branch = leader.page.getByRole('list', { name: '# AIOS 的话题' })
  await expect(branch.getByRole('link', { name: /需求讨论/ })).toBeVisible()
  await expect(branch.getByRole('button', { name: '新话题' })).toHaveCount(0)
  const aiosRow = leader.page.locator('.team-channels li.has-topics', { has: leader.page.getByRole('link', { name: /^AIOS/ }) })
  await aiosRow.hover()
  await aiosRow.locator('> .convo-more').click()
  // 建频道的人在这个菜单里还能直接「添加成员」（打开选人弹窗，这里先取消）
  await leader.page.getByRole('menuitem', { name: '添加成员' }).click()
  const addDialog = leader.page.getByRole('dialog', { name: '添加成员' })
  await expect(addDialog).toBeVisible()
  await shot(leader.page, 'channel-menu-add-people')
  await addDialog.getByRole('button', { name: '取消' }).click()
  await expect(addDialog).toBeHidden()
  await aiosRow.hover()
  await aiosRow.locator('> .convo-more').click()
  await leader.page.getByRole('menuitem', { name: '新话题' }).click()
  const second = leader.page.getByRole('dialog', { name: '在 # AIOS 里新建话题' })
  await second.getByLabel('话题名').fill('Bug 跟进')
  // 话题也能上传图片当图标
  await second.getByRole('button', { name: '选话题图标' }).click()
  await second.getByRole('button', { name: '上传图片' }).click()
  await second.getByLabel('选一张图片当图标').setInputFiles({ ...pictureFile, buffer: Buffer.from(await pngOf(leader.page, '#f97316', 'B'), 'base64') })
  await leader.page.getByRole('dialog', { name: '调整图标' }).getByRole('button', { name: '用这张' }).click()
  await expect(second.getByRole('button', { name: '选话题图标' }).locator('img.channel-pic')).toBeVisible()
  await shot(leader.page, 'topic-icon-picture')
  await second.getByRole('button', { name: '新建话题' }).click()
  await expect(leader.page.getByRole('heading', { name: 'Bug 跟进', level: 1 })).toBeVisible()
  await expect(branch.getByRole('link', { name: /Bug 跟进/ }).locator('img.channel-pic')).toHaveAttribute('src', /icon[/]/)
  await shot(leader.page, 'topic-page')

  // 话题拖着排顺序（只影响自己）：「Bug 跟进」拖到「需求讨论」上面，刷新还在；拖完不会打开话题
  const topicNames = () => branch.locator('a .topic-name').evaluateAll((els) => els.map((e) => e.firstChild?.textContent ?? ''))
  await expect.poll(topicNames).toEqual(['需求讨论', 'Bug 跟进'])
  await leader.page.goto(`/t/${teamId}`)
  // 先进默认频道，再跳回上次打开的话题：等跳完再记地址
  await expect(leader.page.getByRole('heading', { name: 'Bug 跟进', level: 1 })).toBeVisible()
  const here = leader.page.url()
  await dragAbove(leader.page, branch.getByRole('link', { name: /Bug 跟进/ }), branch.getByRole('link', { name: /需求讨论/ }))
  await expect.poll(topicNames).toEqual(['Bug 跟进', '需求讨论'])
  await expect(leader.page).toHaveURL(here)
  await leader.page.reload()
  await expect.poll(topicNames).toEqual(['Bug 跟进', '需求讨论'])

  // 展开、收起话题的箭头在频道那一行（小标题）的最左边
  const aios = leader.page.getByRole('link', { name: /^AIOS/ })
  await expect(aios).not.toContainText('个话题')
  await leader.page.getByRole('button', { name: '收起 # AIOS 的话题' }).click()
  await expect(aios).toContainText('2 个话题')
  const arrow = (await leader.page.getByRole('button', { name: '展开 # AIOS 的话题' }).boundingBox())!
  const row = (await aios.boundingBox())!
  expect(arrow.x + arrow.width).toBeLessThan(row.x + 40)
  // 箭头要好点：不小于 28×28
  expect(Math.min(arrow.width, arrow.height)).toBeGreaterThanOrEqual(28)
  await shot(leader.page, 'topic-collapsed')
  await leader.page.getByRole('button', { name: '展开 # AIOS 的话题' }).click()
  await aios.hover()
  await shot(leader.page, 'topic-expanded-hover')

  // 团队也能拖着排（只影响自己）：「另一组」的头像拖到最上面，刷新还在；拖完右边卡片还是原来的团队
  const teamOrder = () =>
    leader.page.locator('.sidebar-teams .team-pick').evaluateAll((els) => els.map((e) => e.getAttribute('title')))
  await expect.poll(teamOrder).toEqual([teamName, otherTeam])
  const firstTeam = leader.page.getByRole('button', { name: new RegExp(`^${teamName}`) })
  const pressedBefore = await firstTeam.getAttribute('aria-pressed')
  await dragAbove(leader.page, leader.page.getByRole('button', { name: new RegExp(`^${otherTeam}`) }), firstTeam)
  await expect.poll(teamOrder).toEqual([otherTeam, teamName])
  await expect(firstTeam).toHaveAttribute('aria-pressed', pressedBefore!)
  await shot(leader.page, 'team-dragged')
  await leader.page.reload()
  await expect.poll(teamOrder).toEqual([otherTeam, teamName])

  // 团队里的频道照样能用鼠标拖着排（团队能拖以后，频道在团队里面也不受影响）：AIOS 拖到「综合」上面，刷新还在
  const channelList = leader.page.getByRole('region', { name: teamName })
  const channelNames = () =>
    channelList.locator('.team-channels li:not(.topic-branch li) > .convo-item .convo-name').evaluateAll((els) => els.map((e) => e.firstChild?.textContent ?? ''))
  await expect.poll(channelNames).toEqual(['综合', 'AIOS'])
  await dragAbove(leader.page, channelList.getByRole('link', { name: /^AIOS/ }), channelList.getByRole('link', { name: /^综合/ }))
  await expect.poll(channelNames).toEqual(['AIOS', '综合'])
  await expect.poll(teamOrder).toEqual([otherTeam, teamName])
  await shot(leader.page, 'channel-dragged')
  await leader.page.reload()
  await expect.poll(channelNames).toEqual(['AIOS', '综合'])
  await expect.poll(topicNames).toEqual(['Bug 跟进', '需求讨论'])

  // 成员：左栏 AIOS 下面有两个话题，「需求讨论」有 1 条未读
  const member = await newDevice(browser)
  await signInThroughUi(member.page, userM.email, userM.password)
  await member.page.goto(`/t/${teamId}`)
  const memberBranch = member.page.getByRole('list', { name: '# AIOS 的话题' })
  await expect(memberBranch.getByRole('link', { name: /需求讨论/ })).toContainText('1')
  await expect(memberBranch.getByRole('link', { name: /Bug 跟进/ })).toBeVisible()
  await member.page.getByRole('link', { name: /^AIOS/ }).click()
  await expect(member.page.getByRole('heading', { name: 'AIOS', level: 1 })).toBeVisible()
  await member.page.getByRole('link', { name: /^AIOS/ }).hover()
  await shot(member.page, 'topic-sidebar')

  // 频道顶部的「话题」按钮列出这个频道的话题
  // 「需求讨论」有 1 条未读，按钮的名字里带上未读数
  await member.page.getByRole('button', { name: '话题（2 个，1 条未读）' }).click()
  await expect(member.page.getByRole('menuitem', { name: /需求讨论/ })).toBeVisible()
  await shot(member.page, 'topic-list-menu')
  await member.page.getByRole('menuitem', { name: /需求讨论/ }).click()
  await expect(member.page.locator('.msg-scroll .msg', { hasText: '登录页再改一下' })).toBeVisible()

  // 收起 AIOS 的话题：未读加到频道上；再展开
  await member.page.getByRole('button', { name: '收起 # AIOS 的话题' }).click()
  await expect(member.page.getByRole('list', { name: '# AIOS 的话题' })).toHaveCount(0)
  await member.page.getByRole('button', { name: '展开 # AIOS 的话题' }).click()
  await expect(member.page.getByRole('list', { name: '# AIOS 的话题' })).toBeVisible()

  // 负责人关闭「需求讨论」：成员马上不能再发言
  await leader.page.getByRole('list', { name: '# AIOS 的话题' }).getByRole('link', { name: /需求讨论/ }).click()
  await expect(leader.page.getByRole('heading', { name: '需求讨论', level: 1 })).toBeVisible()
  await leader.page.getByRole('button', { name: '更多操作', exact: true }).click()
  // 话题和频道一样是大家共用的，不能只对自己清空聊天记录
  await expect(leader.page.getByRole('menuitem', { name: '清空聊天记录' })).toHaveCount(0)
  await leader.page.getByRole('menuitem', { name: '关闭话题' }).click()
  await expect(member.page.getByText('这个话题已关闭，只有开话题的人和管理频道的人能发言。')).toBeVisible()
  await expect(member.page.getByText('关闭了这个话题')).toBeVisible()
  await shot(member.page, 'topic-closed')

  for (const device of [leader, member]) await device.context.close()
})
