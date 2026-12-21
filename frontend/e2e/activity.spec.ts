import { expect, test, type Page } from '@playwright/test'
import { adminCreatesTeam, api, newDevice, newEmployee, signInThroughUi } from './helpers'

// 动态：A 在频道里 @B → B 的竖栏「动态」显示 1 → 点开跳到那条消息 → 未读数归零；手机宽度底栏五项不挤。

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

const PHONE = { width: 375, height: 812 }

test('activity: a mention shows up in the rail, opens the message and clears; phone tab bar fits five tabs', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const a = await newEmployee(request, `动态甲 ${stamp}`)
  const b = await newEmployee(request, `动态乙 ${stamp}`)
  const teamId = await adminCreatesTeam(`动态团队 ${stamp}`, [a.id, b.id])

  const aDevice = await newDevice(browser)
  const bDevice = await newDevice(browser)
  await aDevice.page.setViewportSize({ width: 1280, height: 800 })
  await bDevice.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(aDevice.page, a.email, a.password)
  await signInThroughUi(bDevice.page, b.email, b.password)

  // 被加进团队也是一条动态：先全部标已读，后面只数 @
  await api(bDevice.page, 'POST', '/api/activity/read-all')
  await bDevice.page.reload()
  const rail = bDevice.page.getByRole('navigation', { name: '聊天和团队' })
  const railActivity = rail.getByRole('link', { name: /^动态/ })
  await expect(railActivity).toBeVisible()
  await expect(railActivity.getByTestId('rail-badge')).toHaveCount(0)

  // A 在默认频道里 @B
  const channels = await api<{ id: string; isDefault: boolean }[]>(aDevice.page, 'GET', `/api/teams/${teamId}/conversations`)
  const general = channels.find((c) => c.isDefault)!
  const text = `@动态乙 看一下这个 ${stamp}`
  await api(aDevice.page, 'POST', `/api/conversations/${general.id}/messages`, {
    clientMsgId: crypto.randomUUID(),
    body: text,
    mentionIds: [b.id],
  })

  // B 不用刷新：竖栏的动态上出现 1
  await expect(railActivity.getByTestId('rail-badge')).toHaveText('1', { timeout: 5_000 })
  await railActivity.click()
  const item = bDevice.page.getByRole('link', { name: /提到了你/ })
  await expect(item).toContainText(text)
  await expect(item).toHaveClass(/is-unread/)
  await shot(bDevice.page, 'activity-desktop-list')

  // 点开：右边是那个频道，跳到那条消息；未读数归零
  await item.click()
  await expect(bDevice.page).toHaveURL(new RegExp(`/activity/t/${teamId}/c/${general.id}`))
  await expect(bDevice.page.locator('.msg-scroll').getByText(text)).toBeVisible()
  await expect(railActivity.getByTestId('rail-badge')).toHaveCount(0)
  await expect(item).not.toHaveClass(/is-unread/)
  await shot(bDevice.page, 'activity-desktop-opened')

  // 手机宽度：先关掉 B 的电脑窗口（开着的话会话里读到了，动态自动算已读），再来一条 @
  await bDevice.context.close()
  // 再来一条 @，底栏五项都在、没有互相盖住、没有横向滚动条
  await api(aDevice.page, 'POST', `/api/conversations/${general.id}/messages`, {
    clientMsgId: crypto.randomUUID(),
    body: `@动态乙 手机上也看一下 ${stamp}`,
    mentionIds: [b.id],
  })
  const phone = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true })
  const p = await phone.newPage()
  await signInThroughUi(p, b.email, b.password)
  const tabs = p.getByRole('navigation', { name: '主导航' })
  // 从左到右：聊天、团队、日历、动态、更多
  const names = ['聊天', '团队', '日历', '动态', '更多']
  for (const name of names) await expect(tabs.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible()
  const boxes = []
  for (const name of names) boxes.push((await tabs.getByRole('link', { name: new RegExp(`^${name}`) }).boundingBox())!)
  for (let i = 0; i < boxes.length; i++) {
    expect(boxes[i].x, `${names[i]} 超出屏幕左边`).toBeGreaterThanOrEqual(0)
    expect(boxes[i].x + boxes[i].width, `${names[i]} 超出屏幕右边`).toBeLessThanOrEqual(PHONE.width)
    if (i > 0) expect(boxes[i].x, `${names[i]} 和前一项重叠`).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width - 1)
  }
  await expect(tabs.getByRole('link', { name: /^动态/ }).getByTestId('rail-badge')).toHaveText('1')
  await tabs.getByRole('link', { name: /^动态/ }).click()
  await expect(p.getByRole('link', { name: /提到了你/ }).first()).toContainText('手机上也看一下')
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await shot(p, 'activity-mobile-list')
  // 点一条进会话，返回回到动态
  await p.getByRole('link', { name: /提到了你/ }).first().click()
  await expect(p.locator('.msg-scroll').getByText(`手机上也看一下 ${stamp}`)).toBeVisible()
  await p.getByRole('link', { name: '返回' }).click()
  await expect(p).toHaveURL(/\/activity$/)
  await shot(p, 'activity-mobile-after')

  await aDevice.context.close()
  await phone.close()
})
