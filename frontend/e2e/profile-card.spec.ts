import { expect, test, type Page } from '@playwright/test'
import { DEV_ADMIN, devAdminPassword, addDepartment, ensureDepartment, newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 资料卡一页看全：管理员在「员工」里给乙填部门；乙在个人资料里填电话；甲打开和乙的私聊、点标题，看到部门和电话。

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

test('profile card: admin sets the department, employee sets phone, colleague sees all', async ({ browser, request }) => {
  const stamp = Date.now()
  await ensureDepartment('财务部')
  await ensureDepartment('人事部')
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  // 1. 管理员在「员工」里按邮箱找到乙，点他：右边就是他的资料
  const admin = await newDevice(browser)
  await admin.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.goto('/admin?tab=employees')
  await admin.page.getByRole('searchbox', { name: '按名字或邮箱找' }).fill(userB.email)
  const item = admin.page.getByRole('region', { name: '员工名单' }).getByRole('button', { name: new RegExp(nameB) })
  await item.click()
  const edit = admin.page.getByRole('region', { name: nameB })
  // 一个人可以在几个部门：先选的是主部门
  await addDepartment(edit, '财务部')
  await addDepartment(edit, '人事部')
  await expect(edit.getByText('主部门', { exact: true }).locator('xpath=..')).toContainText('财务部')
  await expect(edit.getByLabel('职位')).toHaveCount(0)
  await shot(admin.page, 'profile-admin-edit')
  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(edit.getByText('已保存')).toBeVisible()
  await expect(item).toContainText('财务部、人事部')

  // 2. 乙在个人资料里看到部门（只读），自己填电话
  const b = await newDevice(browser)
  await b.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(b.page, userB.email, userB.password)
  await b.page.goto('/profile')
  await expect(b.page.locator('#main').getByText('财务部、人事部')).toBeVisible()
  // 电话那一行本身就是输入框；没有保存按钮：按回车（或离开输入框）自动保存
  await b.page.getByRole('textbox', { name: '电话' }).fill('+60 12-345 6789')
  await b.page.getByRole('textbox', { name: '电话' }).press('Enter')
  await expect(b.page.getByRole('status').filter({ hasText: '已保存' })).toBeVisible()
  await shot(b.page, 'profile-page-phone')

  // 3. 甲和乙私聊，点标题打开资料卡：一页放全，没有滚动条
  const a = await newDevice(browser)
  await a.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(a.page, userA.email, userA.password)
  await startChatThroughUi(a.page, [userB.email])
  await a.page.locator('.convo-title-button').click()
  const card = a.page.getByRole('dialog', { name: '资料' })
  await expect(card).toContainText('财务部')
  await expect(card).toContainText('人事部')
  await expect(card.getByRole('link', { name: '+60 12-345 6789' })).toHaveAttribute('href', 'tel:+60123456789')
  await expect(card.getByRole('button', { name: '语音通话' })).toBeVisible()
  const scrolls = await card.evaluate((el) => el.scrollHeight > el.clientHeight + 1)
  expect(scrolls).toBe(false)
  await shot(a.page, 'profile-card-desktop')

  // 4. 手机宽度：资料卡也一页放下
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const p = await phone.newPage()
  await signInThroughUi(p, userA.email, userA.password)
  await p.locator('.convo-item', { hasText: nameB }).click()
  await p.locator('.convo-title-button').click()
  const mobileCard = p.getByRole('dialog', { name: '资料' })
  await expect(mobileCard).toContainText('财务部')
  expect(await mobileCard.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(false)
  await shot(p, 'profile-card-mobile')

  for (const device of [admin, a, b]) await device.context.close()
  await phone.close()
})
