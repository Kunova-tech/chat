import { expect, test } from '@playwright/test'
import {
  DEV_ADMIN,
  PASSWORD,
  apiDevice,
  credentialsFromMail,
  devAdmin,
  devAdminPassword,
  newDevice,
  newEmployee,
  setOwnPassword,
  signInThroughUi,
  uniqueEmail,
} from './helpers'

test('apply to join, get approved by the admin, sign in with the temporary password and set your own', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const name = `Hong Ming Soon ${stamp}`
  const email = uniqueEmail('e2e')

  // 新人：在新设备上打开登录页，点「申请账号」，填管理员告诉他的公司 ID（dev），找到公司后填真名和邮箱，勾隐私说明，提交
  const n = await newDevice(browser)
  await n.page.goto('/login')
  await n.page.getByRole('link', { name: '申请账号' }).click()
  await expect(n.page).toHaveURL(/\/join$/)
  await n.page.getByLabel('公司 ID').fill('dev')
  await n.page.getByRole('button', { name: '下一步' }).click()
  await expect(n.page).toHaveURL(/\/join\/dev$/)
  await expect(n.page.getByRole('heading', { name: '申请加入 Dev' })).toBeVisible()
  await n.page.getByLabel('真名').fill(name)
  await n.page.getByLabel('邮箱').fill(email)
  await n.page.getByRole('checkbox').check()
  await n.page.getByRole('button', { name: '提交申请' }).click()
  await expect(n.page.getByRole('heading', { name: '申请已提交' })).toBeVisible()

  // 管理员：另一台设备登录 admin@dev，从侧栏进管理后台，按邮箱找到这条申请
  const admin = await newDevice(browser)
  await signInThroughUi(admin.page, DEV_ADMIN, devAdminPassword())
  await admin.page.getByRole('link', { name: '管理后台' }).click()
  await expect(admin.page.getByRole('heading', { name: '管理后台', level: 1 })).toBeVisible()
  const row = admin.page.locator('.admin-card', { hasText: email })
  await expect(row).toBeVisible()
  // 用户名框里有按真名建议的用户名（hms，被占了就 hms2……）
  const usernameBox = row.getByLabel(`${name} 的用户名`)
  await expect(usernameBox).toHaveValue(/^hms\d*$/)
  await row.getByRole('button', { name: '批准' }).click()
  await expect(row).toHaveCount(0)
  await expect(admin.page.getByText(/已批准/)).toBeVisible()

  // 登录信息邮件：用户名是 建议的用户名@dev，还有临时密码
  const { username, tempPassword } = await credentialsFromMail(request, email)
  expect(username).toMatch(/^hms\d*@dev$/)

  // 新人：用用户名和临时密码登录 → 先设新密码 → 进到欢迎页
  await signInThroughUi(n.page, username, tempPassword)
  await expect(n.page).toHaveURL(/\/set-password/)
  await expect(n.page.getByRole('heading', { name: '设置新密码' })).toBeVisible()
  await n.page.getByLabel('新密码', { exact: true }).fill(PASSWORD)
  await n.page.getByLabel('再输一次新密码').fill(PASSWORD)
  await n.page.getByRole('button', { name: '保存新密码' }).click()
  // 设密码要算密码哈希，几个测试文件同时跑时要好几秒
  await expect(n.page).toHaveURL(/\/welcome/, { timeout: 15_000 })
  await expect(n.page.getByRole('heading', { name: `欢迎，${name}` })).toBeVisible()

  // 个人资料页：显示用户名和公司
  await n.page.goto('/profile')
  await expect(n.page.locator('dd', { hasText: username })).toBeVisible()
  await expect(n.page.locator('dd').getByText('Dev', { exact: true })).toBeVisible()

  await n.context.close()
  await admin.context.close()
})

test("someone from another company can't open a dev team's invite link", async ({ browser, request }) => {
  // dev 公司的员工建团队、生成邀请链接
  const owner = await newEmployee(request, `邀请人 ${Date.now()}`)
  const ownerApi = await apiDevice()
  await ownerApi.login(owner.username, owner.password)
  const team = await ownerApi.post<{ id: string }>('/api/teams', { name: '邀请测试团队' })
  const invite = await ownerApi.post<{ url: string }>(`/api/teams/${team.id}/invites`, { role: 'member', expiresInHours: 1 })
  await ownerApi.dispose()

  // 平台管理员建一家新公司和它的第一个超级管理员；他从邮件里拿临时密码，设好自己的密码
  const code = `e2e${Date.now()}`
  const bossEmail = uniqueEmail('e2e')
  const platform = await devAdmin()
  await platform.post('/api/platform/companies', {
    code,
    name: `E2E ${code}`,
    adminName: 'E2E Boss',
    adminEmail: bossEmail,
    adminUsername: 'boss',
    locale: 'zh-CN',
  })
  await platform.dispose()
  const boss = await setOwnPassword(request, bossEmail)
  expect(boss).toBe(`boss@${code}`)

  // 别家公司的人打开 dev 团队的邀请链接：和链接不存在一样
  const x = await newDevice(browser)
  await signInThroughUi(x.page, boss, PASSWORD)
  await x.page.goto(new URL(invite.url).pathname)
  await expect(x.page.getByRole('heading', { name: '邀请不存在' })).toBeVisible()
  await expect(x.page.getByRole('button', { name: /加入/ })).toHaveCount(0)
  await x.context.close()
})
