import { expect, test } from '@playwright/test'
import { DEV_ADMIN, PASSWORD, devAdminPassword, ensureDepartment, newDevice, pickDepartment, signInThroughUi, tempPasswordFromMail, uniqueEmail } from './helpers'

test('admin adds an employee, who signs in with the temporary password and chooses their own', async ({ browser, request }) => {
  const name = `新同事 ${Date.now()}`
  const email = uniqueEmail('e2e')
  await ensureDepartment('财务部')

  // 管理员：点左边栏的「管理」进管理后台，一打开就是「员工」，点「添加员工」填显示名称、邮箱、电话、部门
  const admin = await newDevice(browser)
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.getByRole('link', { name: '管理', exact: true }).click()
  await expect(admin.page.getByRole('heading', { name: '管理后台', level: 1 })).toBeVisible()
  await expect(admin.page.getByRole('tab', { name: '申请' })).toHaveCount(0)
  await admin.page.getByRole('button', { name: '添加员工' }).click()
  const dialog = admin.page.getByRole('dialog')
  await dialog.getByLabel('显示名称').fill(name)
  await dialog.getByLabel('邮箱').fill(email)
  await dialog.getByLabel('电话').fill('012-345 6789')
  await pickDepartment(dialog, '财务部')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await expect(admin.page.getByText(`已添加 ${name}，临时密码发到 ${email}`)).toBeVisible()

  // 新人：登录页没有申请入口；用邮件里的临时密码登录，先到「设置你自己的密码」
  const n = await newDevice(browser)
  await n.page.goto('/join')
  await expect(n.page).toHaveURL(/\/login$/)
  await expect(n.page.getByRole('link', { name: '申请账号' })).toHaveCount(0)
  const temp = await tempPasswordFromMail(request, email)
  await signInThroughUi(n.page, email, temp)
  await expect(n.page.getByRole('heading', { name: '设置你自己的密码' })).toBeVisible({ timeout: 15_000 })
  await n.page.getByLabel('新密码', { exact: true }).fill(PASSWORD)
  await n.page.getByLabel('再输一次新密码').fill(PASSWORD)
  await n.page.getByRole('button', { name: '保存并进入' }).click()

  // 换好密码，接着同意隐私说明，进到聊天页（还没有聊天，提示开一个新聊天）
  await expect(n.page.getByRole('heading', { name: '隐私说明更新了' })).toBeVisible({ timeout: 15_000 })
  await n.page.getByRole('button', { name: '同意并继续' }).click()
  await expect(n.page).toHaveURL(/\/chat/)
  await expect(n.page.getByRole('heading', { name: '开始一个新聊天' })).toBeVisible()

  // 退出后用新密码能登录，临时密码不行了
  await n.context.clearCookies()
  await n.page.goto('/login')
  await n.page.getByLabel('邮箱').fill(email)
  await n.page.getByLabel('密码', { exact: true }).fill(temp)
  await n.page.getByRole('button', { name: '登录' }).click()
  await expect(n.page.getByRole('alert')).toContainText('邮箱或密码不对')
  await signInThroughUi(n.page, email, PASSWORD)
  await expect(n.page.getByRole('heading', { name: '开始一个新聊天' })).toBeVisible()

  await n.context.close()
  await admin.context.close()
})
