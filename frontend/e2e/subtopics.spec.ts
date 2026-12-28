import { expect, test, type Page } from '@playwright/test'
import { adminCreatesTeam, api, newDevice, newEmployee, signInThroughUi } from './helpers'

// 话题、工作组里的子话题（ADR-0037）：员工在自己的工作组里开子话题，频道主马上看到，频道里别的人看不到；
// 收起时未读加到工作组上；手机上长按话题打开菜单新建。

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

interface Conv {
  id: string
}

test('subtopics stay in their workgroup, roll up unread, and open from a long press on the phone', async ({ browser, request }) => {
  const stamp = Date.now()
  const [boss, amy, ben] = await Promise.all(['老板', 'Amy', 'Ben'].map((name) => newEmployee(request, `${name} ${stamp}`)))
  const teamId = await adminCreatesTeam(`子话题组 ${stamp}`, [boss.id, amy.id, ben.id], [boss.id])

  const owner = await newDevice(browser)
  await signInThroughUi(owner.page, boss.email, boss.password)
  const report = await api<Conv>(owner.page, 'POST', `/api/teams/${teamId}/channels`, {
    name: 'Report', isPrivate: true, memberIds: [amy.id, ben.id],
  })
  const marketing = await api<Conv>(owner.page, 'POST', `/api/conversations/${report.id}/workgroups`, { name: 'Marketing', memberIds: [amy.id] })
  await api<Conv>(owner.page, 'POST', `/api/conversations/${report.id}/topics`, { name: '活动策划' })
  await owner.page.goto(`/t/${teamId}/c/${report.id}`)
  const other = await newDevice(browser)
  await signInThroughUi(other.page, ben.email, ben.password)
  await other.page.goto(`/t/${teamId}/c/${report.id}`)

  // Amy 是工作组里的普通成员：鼠标移到工作组上，点「＋」开子话题，直接进去
  const member = await newDevice(browser)
  const page = member.page
  await signInThroughUi(page, amy.email, amy.password)
  await page.goto(`/t/${teamId}/c/${report.id}`)
  const list = page.locator('.team-channels')
  const group = list.getByRole('link', { name: /^Marketing/ })
  await group.hover()
  await shot(page, '1-hover')
  await list.getByRole('button', { name: '在「Marketing」里新建子话题' }).click()
  const dialog = page.getByRole('dialog', { name: '在「Marketing」里新建子话题' })
  await dialog.getByLabel('子话题名').fill('周报')
  await shot(page, '2-dialog')
  await dialog.getByRole('button', { name: '新建子话题' }).click()
  await expect(page.getByRole('heading', { name: '周报', level: 1 })).toBeVisible()
  await expect(page.locator('.convo-head').getByRole('link', { name: 'Marketing' })).toHaveAttribute('href', `/t/${teamId}/c/${marketing.id}`)
  await page.locator('.composer [contenteditable=true], .composer textarea').first().fill('这周的周报')
  await page.keyboard.press('Enter')
  await expect(page.locator('.convo').getByText('这周的周报')).toBeVisible()
  await shot(page, '3-subtopic')

  // 频道主马上看到，带未读；收起工作组，未读在工作组那一行
  const mine = owner.page.locator('.team-channels')
  await expect(mine.getByRole('link', { name: /^周报/ })).toContainText('1')
  await shot(owner.page, '4-owner')
  await mine.getByRole('button', { name: '收起「Marketing」的子话题' }).click()
  await expect(mine.getByRole('link', { name: /^周报/ })).toHaveCount(0)
  await expect(mine.getByRole('link', { name: /^Marketing/ })).toContainText('1')
  await shot(owner.page, '5-collapsed')
  await mine.getByRole('link', { name: /^Marketing/ }).click()
  await expect(owner.page.getByRole('button', { name: /^子话题（1 个/ })).toBeVisible()
  await shot(owner.page, '6-workgroup')

  // Ben 在频道里、不在工作组：什么都看不到，直接打开地址也不行
  const theirs = other.page.locator('.team-channels')
  await expect(theirs.getByRole('link', { name: /^活动策划/ })).toBeVisible()
  await expect(theirs.getByRole('link', { name: /^(周报|Marketing)/ })).toHaveCount(0)

  // 手机上长按话题：手指没动就松开，打开菜单，新建子话题
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'zh-CN' })
  const p = await phone.newPage()
  await signInThroughUi(p, boss.email, boss.password)
  await p.goto(`/teams?open=${teamId}`)
  const topic = p.locator('.team-channels').getByRole('link', { name: /^活动策划/ })
  await expect(topic).toBeVisible()
  const box = (await topic.boundingBox())!
  const at = { x: box.x + 60, y: box.y + box.height / 2 }
  const cdp = await phone.newCDPSession(p)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
  await p.waitForTimeout(450)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(p.getByRole('menuitem', { name: '新子话题' })).toBeVisible()
  await shot(p, '7-phone-menu')
  await p.getByRole('menuitem', { name: '新子话题' }).click()
  const sheet = p.getByRole('dialog', { name: '在「活动策划」里新建子话题' })
  await sheet.getByLabel('子话题名').fill('场地')
  await sheet.getByRole('button', { name: '新建子话题' }).click()
  await expect(p.getByRole('heading', { name: '场地', level: 1 })).toBeVisible()
  await shot(p, '8-phone-subtopic')
  await expect(theirs.getByRole('link', { name: /^场地/ })).toBeVisible()
  await p.goto(`/teams?open=${teamId}`)
  await expect(p.locator('.team-channels').getByRole('link', { name: /^场地/ })).toBeVisible()
  await shot(p, '9-phone-list')
  await p.goto(`/t/${teamId}/c/${marketing.id}?tab=profile`)
  await expect(p.getByText('子话题', { exact: true })).toBeVisible()
  await shot(p, '10-phone-profile')
})
