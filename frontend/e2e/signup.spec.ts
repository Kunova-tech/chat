import { expect, test } from '@playwright/test'
import { DEV_ADMIN, PASSWORD, devAdminPassword, newDevice, setupLinkFromMail, signInThroughUi, uniqueEmail } from './helpers'

test('apply, get approved, set your password from the email link', async ({ browser, request }) => {
  const stamp = Date.now()
  const name = `Hong Ming Soon ${stamp}`
  const email = uniqueEmail('e2e')

  // 新人：在新设备上打开登录页，点「申请账号」，填真名和邮箱，勾隐私说明，提交
  const n = await newDevice(browser)
  await n.page.goto('/login')
  await n.page.getByRole('link', { name: '申请账号' }).click()
  await expect(n.page).toHaveURL(/\/join$/)
  await n.page.getByLabel('真名').fill(name)
  await n.page.getByLabel('邮箱').fill(email)
  await n.page.getByRole('checkbox').check()
  await n.page.getByRole('button', { name: '提交申请' }).click()
  await expect(n.page.getByRole('heading', { name: '申请已提交' })).toBeVisible()

  // 管理员：另一台设备登录，从头像菜单进管理后台，按邮箱找到这条申请，批准
  const admin = await newDevice(browser)
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.getByRole('button', { name: '打开我的菜单' }).click()
  await admin.page.getByRole('menuitem', { name: '管理后台' }).click()
  await expect(admin.page.getByRole('heading', { name: '管理后台', level: 1 })).toBeVisible()
  const row = admin.page.locator('.admin-card', { hasText: email })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '批准' }).click()
  await expect(row).toHaveCount(0)
  await expect(admin.page.getByText(/已批准/)).toBeVisible()

  // 新人：打开邮件里的链接，设密码，申请时已经同意过隐私说明，直接进到聊天页（还没有聊天，提示开一个新聊天）
  const token = await setupLinkFromMail(request, email)
  await n.page.goto(`/set-password?token=${token}`)
  await expect(n.page.getByRole('heading', { name: '设置密码' })).toBeVisible()
  await n.page.getByLabel('新密码', { exact: true }).fill(PASSWORD)
  await n.page.getByLabel('再输一次新密码').fill(PASSWORD)
  await n.page.getByRole('button', { name: '保存新密码' }).click()
  // 设密码要算密码哈希，几个测试文件同时跑时要好几秒
  await expect(n.page).toHaveURL(/\/chat/, { timeout: 15_000 })
  await expect(n.page.getByRole('heading', { name: '开始一个新聊天' })).toBeVisible()

  // 退出后用邮箱和新密码能登录
  await n.context.clearCookies()
  await signInThroughUi(n.page, email, PASSWORD)
  await expect(n.page.getByRole('heading', { name: '开始一个新聊天' })).toBeVisible()

  await n.context.close()
  await admin.context.close()
})

test('admin adds an employee directly', async ({ browser, request }) => {
  const name = `直接添加 ${Date.now()}`
  const email = uniqueEmail('e2e')

  // 管理员：进管理后台的「员工」，点「添加员工」填真名和邮箱
  const admin = await newDevice(browser)
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.getByRole('button', { name: '打开我的菜单' }).click()
  await admin.page.getByRole('menuitem', { name: '管理后台' }).click()
  await admin.page.getByRole('tab', { name: '员工' }).click()
  await admin.page.getByRole('button', { name: '添加员工' }).click()
  const dialog = admin.page.getByRole('dialog')
  await dialog.getByLabel('真名').fill(name)
  await dialog.getByLabel('邮箱').fill(email)
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await expect(admin.page.getByText(`已添加 ${name}`)).toBeVisible()

  // 新人：打开邮件里的链接，设密码；管理员直接加的没同意过隐私说明，先到同意页，同意后到聊天页
  const n = await newDevice(browser)
  const token = await setupLinkFromMail(request, email)
  await n.page.goto(`/set-password?token=${token}`)
  await n.page.getByLabel('新密码', { exact: true }).fill(PASSWORD)
  await n.page.getByLabel('再输一次新密码').fill(PASSWORD)
  await n.page.getByRole('button', { name: '保存新密码' }).click()
  await expect(n.page.getByRole('heading', { name: '隐私说明更新了' })).toBeVisible({ timeout: 15_000 })
  await n.page.getByRole('button', { name: '同意并继续' }).click()
  await expect(n.page).toHaveURL(/\/chat/)
  await expect(n.page.getByRole('heading', { name: '开始一个新聊天' })).toBeVisible()

  await n.context.close()
  await admin.context.close()
})
