import { expect, test } from '@playwright/test'
import {
  DEV_ADMIN,
  PASSWORD,
  devAdminPassword,
  newDevice,
  newEmployee,
  platformCreatesCompany,
  signInThroughUi,
  tempPasswordFromMail,
  uniqueEmail,
} from './helpers'

// 多家公司（ADR-0025）：超级管理员开公司，新公司的管理员自己加员工；公司之间互相看不到

test('super admin opens a company, whose admin adds an employee and cannot find kunzz people', async ({ browser, request }) => {
  // kunzz 里的一个人，新公司那边不该找得到他
  const kunzzPerson = await newEmployee(request, `kunzz 同事 ${Date.now()}`)

  // 超级管理员：左边栏「管理」→「所有公司」→「开新公司」，填公司名称和第一位管理员
  const companyName = `e2e 公司 ${Date.now()}`
  const bossEmail = uniqueEmail('e2e-boss')
  const top = await newDevice(browser)
  await signInThroughUi(top.page, DEV_ADMIN, devAdminPassword())
  await top.page.getByRole('link', { name: '管理', exact: true }).click()
  await top.page.getByRole('tab', { name: '所有公司' }).click()
  await expect(top.page.getByRole('region', { name: '公司' })).toBeVisible()
  await expect(top.page.getByText('超级管理员能看到每家公司的名称、人数、管理员的名字和邮箱，看不到聊天。')).toBeVisible()
  await top.page.getByRole('button', { name: '开新公司' }).click()
  const dialog = top.page.getByRole('dialog', { name: '开一家新公司' })
  await dialog.getByLabel('公司名称').fill(companyName)
  await dialog.getByLabel('显示名称').fill('新公司老板')
  await dialog.getByLabel('邮箱').fill(bossEmail)
  await dialog.getByRole('button', { name: '开通', exact: true }).click()
  await expect(top.page.getByText(`已开通「${companyName}」，临时密码发到 ${bossEmail}`)).toBeVisible()
  await expect(top.page.getByText(companyName, { exact: true })).toBeVisible()

  // 新公司的管理员：用邮件里的临时密码登录，先换成自己的密码，再同意隐私说明
  const boss = await newDevice(browser)
  await signInThroughUi(boss.page, bossEmail, await tempPasswordFromMail(request, bossEmail))
  await expect(boss.page.getByRole('heading', { name: '设置你自己的密码' })).toBeVisible({ timeout: 15_000 })
  await boss.page.getByLabel('新密码', { exact: true }).fill(PASSWORD)
  await boss.page.getByLabel('再输一次新密码').fill(PASSWORD)
  await boss.page.getByRole('button', { name: '保存并进入' }).click()
  await expect(boss.page.getByRole('heading', { name: '隐私说明更新了' })).toBeVisible({ timeout: 15_000 })
  await boss.page.getByRole('button', { name: '同意并继续' }).click()
  await expect(boss.page).toHaveURL(/\/chat/)
  // 他是自己公司的管理员，不是超级管理员：有「管理」，里面没有「所有公司」
  await expect(boss.page.getByRole('link', { name: '管理', exact: true })).toBeVisible()

  // 管理后台里添加一个员工
  const staffName = `新公司员工 ${Date.now()}`
  const staffEmail = uniqueEmail('e2e')
  await boss.page.getByRole('link', { name: '管理', exact: true }).click()
  await expect(boss.page.getByText(companyName, { exact: true })).toBeVisible()
  await expect(boss.page.getByRole('tab', { name: '所有公司' })).toHaveCount(0)
  await boss.page.getByRole('button', { name: '添加员工' }).click()
  const add = boss.page.getByRole('dialog')
  await add.getByLabel('显示名称').fill(staffName)
  await add.getByLabel('邮箱').fill(staffEmail)
  await add.getByRole('button', { name: '添加', exact: true }).click()
  await expect(boss.page.getByText(`已添加 ${staffName}，临时密码发到 ${staffEmail}`)).toBeVisible()
  // kunzz 的人不在员工名单里
  await expect(boss.page.getByText(kunzzPerson.email)).toHaveCount(0)

  // 「新聊天」里按邮箱搜 kunzz 的人：服务器不给，列表里也没有
  await boss.page.goto('/chat')
  await boss.page.getByRole('button', { name: '新聊天' }).first().click()
  const pick = boss.page.getByRole('dialog', { name: '新聊天' })
  const searched = boss.page.waitForResponse((r) => r.url().includes('/api/users?query=') && r.ok())
  await pick.getByLabel('搜索同事').fill(kunzzPerson.email)
  const found = (await (await searched).json()) as { id: string }[]
  expect(found.map((p) => p.id)).not.toContain(kunzzPerson.id)
  await expect(pick.getByRole('button', { name: new RegExp(kunzzPerson.email.replace(/[.+]/g, '\\$&')) })).toHaveCount(0)

  await boss.context.close()
  await top.context.close()
})

test('people in two companies cannot see each other', async ({ request, browser }) => {
  const kunzzPerson = await newEmployee(request, `kunzz 同事 ${Date.now()}`)
  const other = await platformCreatesCompany(request)

  // 另一家公司的管理员搜 kunzz 的人：接口里就没有
  const boss = await newDevice(browser)
  await signInThroughUi(boss.page, other.admin.email, other.admin.password)
  const people = await boss.page.evaluate(async (email) => {
    const res = await fetch(`/api/users?query=${encodeURIComponent(email)}&limit=10`, { credentials: 'include' })
    return (await res.json()) as { id: string }[]
  }, kunzzPerson.email)
  expect(people.map((p) => p.id)).not.toContain(kunzzPerson.id)
  // 按 id 查也查不到
  const byId = await boss.page.evaluate(async (id) => {
    const res = await fetch(`/api/users?ids=${id}`, { credentials: 'include' })
    return (await res.json()) as { id: string }[]
  }, kunzzPerson.id)
  expect(byId).toEqual([])

  // kunzz 的人也找不到另一家公司的管理员
  const k = await newDevice(browser)
  await signInThroughUi(k.page, kunzzPerson.email, kunzzPerson.password)
  const back = await k.page.evaluate(async (email) => {
    const res = await fetch(`/api/users?query=${encodeURIComponent(email)}&limit=10`, { credentials: 'include' })
    return (await res.json()) as { id: string }[]
  }, other.admin.email)
  expect(back.map((p) => p.id)).not.toContain(other.admin.id)

  await k.context.close()
  await boss.context.close()
})

test('super admin adds a second admin on the company page, then removes them; the last admin cannot be removed', async ({
  browser,
  request,
}) => {
  const company = await platformCreatesCompany(request)
  const top = await newDevice(browser)
  await signInThroughUi(top.page, DEV_ADMIN, devAdminPassword())
  await top.page.getByRole('link', { name: '管理', exact: true }).click()
  await top.page.getByRole('tab', { name: '所有公司' }).click()
  // 点公司，右边换成这家公司
  await top.page.getByRole('link', { name: company.name }).click()
  await expect(top.page).toHaveURL(new RegExp(`/admin\\?tab=companies&company=${company.companyId}$`))

  // 只有一个管理员：他那一行没有「⋯」，取消不了
  const firstAdmin = `${company.name} 管理员`
  await expect(top.page.getByRole('button', { name: `${firstAdmin} 的更多操作` })).toHaveCount(0)

  // 加第二个管理员
  const secondName = `第二管理员 ${Date.now()}`
  const secondEmail = uniqueEmail('e2e-admin2')
  await top.page.getByRole('button', { name: '添加管理员' }).click()
  const add = top.page.getByRole('dialog', { name: `给「${company.name}」添加管理员` })
  await add.getByLabel('显示名称').fill(secondName)
  await add.getByLabel('邮箱').fill(secondEmail)
  await add.getByRole('button', { name: '添加', exact: true }).click()
  await expect(top.page.getByText(`已添加 ${secondName}，临时密码发到 ${secondEmail}`)).toBeVisible()

  // 两个管理员了：「⋯ → 取消管理员」，先问一次，确认后他不在名单里
  await top.page.getByRole('button', { name: `${secondName} 的更多操作` }).click()
  await top.page.getByRole('menuitem', { name: '取消管理员' }).click()
  const ask = top.page.getByRole('dialog', { name: `取消 ${secondName} 的管理员？` })
  await ask.getByRole('button', { name: '取消管理员' }).click()
  await expect(top.page.getByText(`${secondName} 已经不是管理员了`)).toBeVisible()
  await expect(top.page.getByRole('button', { name: `${secondName} 的更多操作` })).toHaveCount(0)
  await expect(top.page.getByText(secondEmail)).toHaveCount(0)

  await top.context.close()
})
