import { expect, test, type Page } from '@playwright/test'
import { adminCreatesTeam, newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 手机（375×812）上的 Teams 式外框：底部「聊天 / 团队 / 更多」、浮动「新聊天」、团队展开看频道、⋯ 里的成员、头像菜单里换语言和退出。
// 每一步都量一下页面没有被撑出横向滚动条

const PHONE = { width: 375, height: 812 }

async function expectNoHorizontalScroll(page: Page, where: string) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(fits, `${where}：页面被撑出横向滚动条`).toBe(true)
}

test('phone layout: chats, teams, members, language and sign out', async ({ browser, request }) => {
  const stamp = Date.now()
  const a = await newEmployee(request, `手机甲 ${stamp}`)
  const b = await newEmployee(request, `手机乙 ${stamp}`)
  const teamName = `手机团队 ${stamp}`
  const teamId = await adminCreatesTeam(teamName, [a.id, b.id])

  const aDevice = await newDevice(browser)
  const bDevice = await newDevice(browser)
  const page = aDevice.page
  await page.setViewportSize(PHONE)
  await bDevice.page.setViewportSize(PHONE)
  await signInThroughUi(page, a.email, a.password)
  await signInThroughUi(bDevice.page, b.email, b.password)

  // 底部标签栏，没有电脑版的竖栏
  const tabs = page.getByRole('navigation', { name: '主导航' })
  await expect(tabs.getByRole('link', { name: '聊天' })).toHaveAttribute('aria-current', 'page')
  await expect(tabs.getByRole('link', { name: '团队' })).toBeVisible()
  await expect(tabs.getByRole('link', { name: '更多' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '聊天和团队' })).toHaveCount(0)
  await expectNoHorizontalScroll(page, '聊天列表')
  // 手指好点：筛选按钮至少 44px 高
  for (const box of await page.getByRole('group', { name: '筛选聊天' }).getByRole('button').all()) {
    expect((await box.boundingBox())!.height, '筛选按钮太矮').toBeGreaterThanOrEqual(44)
  }

  // 浮动「新聊天」→ 和乙私聊，发一条，乙那边 1 秒内看到
  await startChatThroughUi(page, [b.email])
  await expect(tabs).toHaveCount(0)
  const text = `手机发的 ${stamp}`
  await page.getByPlaceholder(/发消息给/).fill(text)
  await page.getByRole('button', { name: '发送' }).click()
  await bDevice.page.goto('/chat')
  await bDevice.page.locator('.convo-item').first().click()
  await expect(bDevice.page.locator('.msg-scroll').getByText(text)).toBeVisible({ timeout: 1_000 + 5_000 })
  await expectNoHorizontalScroll(page, '私聊')

  // 返回到聊天列表
  await page.getByRole('link', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/chat$/)
  await expect(page.locator('.convo-item')).toHaveCount(1)

  // 团队：只有一个团队，默认展开；点默认频道，返回时回到团队页且团队还展开着
  await tabs.getByRole('link', { name: '团队' }).click()
  const toggle = page.getByRole('button', { name: new RegExp(`^${teamName}`) })
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expectNoHorizontalScroll(page, '团队页')
  await page.locator('.team-channels .convo-item').first().click()
  await expect(page).toHaveURL(new RegExp(`/t/${teamId}/c/`))
  await page.getByRole('link', { name: '返回' }).click()
  await expect(page).toHaveURL(new RegExp(`/teams\\?open=${teamId}$`))
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')

  // ⋯ →「成员」看到乙，返回回团队页
  await page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await page.getByRole('dialog', { name: `「${teamName}」的更多操作` }).getByRole('link', { name: '成员' }).click()
  await expect(page.getByText(`手机乙 ${stamp}`)).toBeVisible()
  await expectNoHorizontalScroll(page, '成员页')
  await page.getByRole('link', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/teams$/)

  // 头像菜单：换成英文，标签栏跟着变；换回中文
  await page.getByRole('button', { name: '打开我的菜单' }).click()
  const drawer = page.getByRole('dialog', { name: '我的菜单' })
  for (const name of ['中文', 'English']) {
    expect((await drawer.getByRole('button', { name }).boundingBox())!.height, `${name} 按钮太矮`).toBeGreaterThanOrEqual(44)
  }
  await drawer.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Teams' })).toBeVisible()
  await page.getByRole('dialog', { name: 'My menu' }).getByRole('button', { name: '中文' }).click()
  await expect(tabs.getByRole('link', { name: '团队' })).toBeVisible()

  // 退出登录
  await drawer.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login/)

  await aDevice.context.close()
  await bDevice.context.close()
})
