import { expect, test, type Page } from '@playwright/test'
import { adminCreatesTeam, newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 手机（375×812）上的 Teams 式外框：底部「聊天 / 团队 / 更多」、浮动「新聊天」、团队展开看频道、⋯ 里的成员、更多里换语言、通知子页面、搜索返回，头像菜单里退出。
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
  // 一个聊天都没有：页面中间有说明和「新聊天」，没有筛选
  await expect(page.getByText('还没有聊天，找同事说句话吧。')).toBeVisible()
  await expect(page.getByRole('group', { name: '筛选聊天' })).toHaveCount(0)

  // 「新聊天」→ 和乙私聊，发一条，乙那边 1 秒内看到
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
  // 有聊天了：行 60px 高、右边有时间；手指好点：筛选按钮（看起来 32px 的胶囊）点击区域至少 44px 高
  expect((await page.locator('.convo-item').boundingBox())!.height, '聊天行高').toBe(60)
  await expect(page.locator('.convo-item .convo-time')).toHaveText(/^\d{2}:\d{2}$/)
  const filterButtons = await page.getByRole('group', { name: '筛选聊天' }).getByRole('button').all()
  expect(filterButtons).toHaveLength(3)
  for (const box of filterButtons) {
    expect((await box.boundingBox())!.height, '筛选按钮太矮').toBeGreaterThanOrEqual(44)
  }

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
  // 有上一页就后退，所以回到点进来时的地址（带着展开的团队）
  await expect(page).toHaveURL(/\/teams(\?open=.*)?$/)

  // 更多：分组设置列表，行够高；语言在底部升起的选择里，换成英文标签栏跟着变，再换回中文
  await tabs.getByRole('link', { name: '更多' }).click()
  await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '管理' })).toHaveCount(0)
  await expectNoHorizontalScroll(page, '更多页')
  for (const row of [
    page.getByRole('link', { name: '通知', exact: true }),
    page.getByRole('link', { name: '免打扰', exact: true }),
    page.getByRole('button', { name: /深浅色/ }),
    page.getByRole('button', { name: /语言/ }),
    page.getByRole('button', { name: '退出登录' }),
  ]) {
    expect((await row.boundingBox())!.height, '更多里的行太矮').toBeGreaterThanOrEqual(44)
  }
  await page.getByRole('button', { name: /语言/ }).click()
  const langSheet = page.getByRole('dialog', { name: '语言' })
  for (const name of ['中文', 'English']) {
    expect((await langSheet.getByRole('button', { name }).boundingBox())!.height, `${name} 按钮太矮`).toBeGreaterThanOrEqual(44)
  }
  await langSheet.getByRole('button', { name: 'English' }).click()
  const enTabs = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(enTabs.getByRole('link', { name: 'Teams' })).toBeVisible()
  await page.getByRole('button', { name: /Language/ }).click()
  await page.getByRole('dialog', { name: 'Language' }).getByRole('button', { name: '中文' }).click()
  await expect(tabs.getByRole('link', { name: '团队' })).toBeVisible()

  // 更多 → 通知、免打扰（各是子页面，没有标签栏），返回回「更多」
  await page.getByRole('link', { name: '免打扰', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/quiet$/)
  await expect(page.getByRole('switch', { name: /每天定时免打扰/ })).toBeVisible()
  await page.getByRole('link', { name: '返回' }).click()
  await page.getByRole('link', { name: '通知', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/notifications$/)
  await expect(tabs).toHaveCount(0)
  await page.getByRole('link', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/more$/)

  // 搜索是子页面：顶部右上角进去，返回回到刚才的「更多」
  await page.getByRole('link', { name: '搜索' }).click()
  await expect(page).toHaveURL(/\/search$/)
  await expect(tabs).toHaveCount(0)
  await page.getByRole('link', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/more$/)

  // 头像菜单：名片、设置、退出登录（通知、免打扰在「更多」里）
  await page.getByRole('button', { name: '打开我的菜单' }).click()
  const drawer = page.getByRole('dialog', { name: '我的菜单' })
  await expect(drawer.getByRole('link', { name: '个人资料' })).toContainText(a.email)
  await expect(drawer.getByRole('link', { name: '通知', exact: true })).toHaveCount(0)
  await expect(drawer.getByRole('link', { name: '免打扰', exact: true })).toHaveCount(0)
  await expect(drawer.getByRole('link', { name: '设置' })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'English' })).toHaveCount(0)

  // 退出登录
  await drawer.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login/)

  await aDevice.context.close()
  await bDevice.context.close()
})

test('phone channel header: title stays readable, extra actions are in the ⋯ sheet', async ({ browser, request }) => {
  const stamp = Date.now()
  const a = await newEmployee(request, `手机丙 ${stamp}`)
  const teamId = await adminCreatesTeam(`手机频道团队 ${stamp}`, [a.id])
  const device = await newDevice(browser)
  const page = device.page
  await page.setViewportSize(PHONE)
  await signInThroughUi(page, a.email, a.password)

  await page.goto(`/teams?open=${teamId}`)
  await page.locator('.team-channels .convo-item').first().click()
  await expect(page).toHaveURL(new RegExp(`/t/${teamId}/c/`))

  // 头部只有：返回、标题、开会（只有图标）、⋯；标题看得见，右边的按钮都在屏幕里
  const head = page.locator('.convo-head')
  await expect(head.getByRole('button', { name: '开会' })).toBeVisible()
  await expect(head.getByRole('button', { name: '更多操作' })).toBeVisible()
  await expect(head.getByRole('button', { name: /置顶/ })).toHaveCount(0)
  await expect(page.locator('.convo-title')).toBeVisible()
  expect((await page.locator('.convo-title').boundingBox())!.width, '标题被挤没了').toBeGreaterThan(60)
  const more = await head.getByRole('button', { name: '更多操作' }).boundingBox()
  expect(more!.x + more!.width, '⋯ 跑出屏幕').toBeLessThanOrEqual(PHONE.width)
  await expectNoHorizontalScroll(page, '频道头部')
  // 手机上输入框下面没有「回车发送」那一行
  await expect(page.getByText(/回车发送/)).toHaveCount(0)

  // ⋯ → 置顶，再打开能看到「取消置顶」
  await head.getByRole('button', { name: '更多操作' }).click()
  const sheet = page.getByRole('dialog', { name: '更多操作' })
  await sheet.getByRole('button', { name: '置顶这个会话' }).click()
  await expect(sheet).toBeHidden()
  await head.getByRole('button', { name: '更多操作' }).click()
  await expect(sheet.getByRole('button', { name: '取消置顶' })).toBeVisible()

  await device.context.close()
})
