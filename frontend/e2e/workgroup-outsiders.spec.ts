import { expect, test, type Page } from '@playwright/test'
import { adminCreatesTeam, api, newDevice, newEmployee, orderSaved, signInThroughUi } from './helpers'

// 工作组能拉团队里、不在频道里的人（ADR-0035）：他只看得到这个工作组，频道只是左栏里一行点不开的标题

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

test('a teammate outside the channel can be picked for a workgroup and sees only that workgroup', async ({ browser, request }) => {
  const stamp = Date.now()
  const [boss, amy, dan] = await Promise.all(['老板', 'Amy', '小陈'].map((name) => newEmployee(request, `${name} ${stamp}`)))
  const teamId = await adminCreatesTeam(`开放组 ${stamp}`, [boss.id, amy.id, dan.id], [boss.id])
  const owner = await newDevice(browser)
  const page = owner.page
  await signInThroughUi(page, boss.email, boss.password)
  const report = await api<{ id: string }>(page, 'POST', `/api/teams/${teamId}/channels`, { name: 'Report', isPrivate: true, memberIds: [amy.id] })
  await api(page, 'POST', `/api/conversations/${report.id}/topics`, { name: '活动策划' })
  const design = await api<{ id: string }>(page, 'POST', `/api/conversations/${report.id}/workgroups`, { name: 'Design', memberIds: [] })

  const other = await newDevice(browser)
  await signInThroughUi(other.page, dan.email, dan.password)
  await other.page.goto(`/t/${teamId}`)

  // 频道主新建工作组：小陈排在频道成员后面，标着「不在频道」
  await page.goto(`/t/${teamId}/c/${report.id}`)
  const mine = page.locator('.team-channels')
  const channel = mine.getByRole('link', { name: /^Report/ })
  await channel.hover()
  await channel.locator('xpath=..').locator('> .convo-more').click()
  await page.getByRole('menuitem', { name: '新工作组' }).click()
  const dialog = page.getByRole('dialog', { name: '在 # Report 里新建工作组' })
  await dialog.getByLabel('工作组名').fill('Marketing')
  const people = dialog.locator('.workgroup-candidates li')
  // 建团队的管理员也在团队里，所以一共三个人
  await expect(people).toHaveCount(3)
  await expect(people.first()).toHaveText(/Amy/)
  await expect(people.first()).not.toHaveText(/不在频道/)
  await expect(people.filter({ hasText: '小陈' })).toHaveText(/不在频道/)
  await dialog.getByRole('checkbox', { name: /小陈/ }).check()
  await shot(page, 'w1-pick')
  await dialog.getByRole('button', { name: '新建工作组' }).click()
  await expect(page.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible()

  // 小陈马上看到：Report 是一行点不开的标题，下面只有 Marketing
  const theirs = other.page.locator('.team-channels')
  const group = theirs.getByRole('link', { name: /^Marketing/ })
  await expect(group).toBeVisible()
  await expect(theirs.locator('.is-outside')).toHaveText(/^Report/)
  // 除了团队的「综合」，只有这一个
  await expect(theirs.getByRole('link')).toHaveText([/^综合/, /^Marketing/])
  await group.click()
  await expect(other.page.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible()
  await other.page.locator('.composer [contenteditable=true], .composer textarea').first().fill('大家好')
  await other.page.keyboard.press('Enter')
  await expect(page.locator('.convo').getByText('大家好')).toBeVisible()
  await shot(other.page, 'w2-outsider')
  // 直接打开频道的地址不行
  const blocked = await other.page.evaluate((id) => fetch(`/api/conversations/${id}`).then((r) => r.status), report.id)
  expect(blocked).toBe(404)

  // 详情面板里的「添加」开的是工作组成员，不是频道的管理页
  await page.locator('.details-panel').getByRole('button', { name: '添加' }).click()
  const members = page.getByRole('dialog', { name: '「Marketing」的成员' })
  await expect(members.getByText('不在频道')).toHaveCount(2)
  await shot(page, 'w3-members')
  await members.getByRole('button', { name: /^把 Amy/ }).click()
  await expect(members.getByRole('button', { name: /^把 Amy.*移出/ })).toBeVisible()
  await members.getByRole('button', { name: '关闭' }).first().click()

  // 再进一个工作组：能拖着排顺序，刷新还在；频道改名马上跟着变
  await api(page, 'POST', `/api/conversations/${design.id}/members`, { userIds: [dan.id] })
  const second = theirs.getByRole('link', { name: /^Design/ })
  await expect(second).toBeVisible()
  const order = async () => (await theirs.locator('.topic-name').allInnerTexts()).map((x) => x.split('，')[0].trim())
  const before = await order()
  const [upper, lower] = before[0] === 'Design' ? [second, group] : [group, second]
  const a = (await lower.boundingBox())!
  const b = (await upper.boundingBox())!
  await other.page.mouse.move(a.x + 90, a.y + a.height / 2)
  await other.page.mouse.down()
  await other.page.mouse.move(a.x + 90, a.y, { steps: 4 })
  await other.page.mouse.move(a.x + 90, b.y + 3, { steps: 12 })
  await orderSaved(other.page, () => other.page.mouse.up())
  expect(await order()).toEqual([...before].reverse())
  await api(page, 'PATCH', `/api/conversations/${report.id}`, { name: '周报频道' })
  await expect(theirs.locator('.is-outside')).toHaveText(/^周报频道/)
  await other.page.reload()
  await expect(theirs.locator('.is-outside')).toHaveText(/^周报频道/)
  expect(await order()).toEqual([...before].reverse())
  await shot(other.page, 'w4-order')

  // 手机：看得到、点得开，返回回到团队页
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'zh-CN' })
  const p = await phone.newPage()
  await signInThroughUi(p, dan.email, dan.password)
  await p.goto(`/teams?open=${teamId}`)
  await expect(p.locator('.is-outside')).toBeVisible()
  await shot(p, 'w5-phone')
  await p.goto(`/t/${teamId}/c/${design.id}`)
  await expect(p.getByRole('heading', { name: 'Design', level: 1 })).toBeVisible()
  await p.getByRole('link', { name: /返回/ }).first().click()
  await expect(p.locator('.is-outside')).toBeVisible()

  // 移出工作组：标题和工作组一起消失
  for (const id of [design.id, new URL(page.url()).pathname.split('/').pop()!]) {
    await api(page, 'DELETE', `/api/conversations/${id}/members/${dan.id}`)
  }
  await expect(theirs.locator('.is-outside')).toHaveCount(0)
})
