import { expect, test, type Page } from '@playwright/test'
import { api, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 资料卡上像 Teams 那一块：甲在洛杉矶（浏览器时区自动报上去）、设了工作时间、正在开会；
// 乙（吉隆坡）点开甲的资料卡，看到「忙碌 · 几点结束」、甲的工作时间、甲那边的当地时间和时差

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

test('availability: the profile card shows busy, work hours and local time of a colleague in another time zone', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const userA = await newEmployee(request, `甲 ${stamp}`)
  const userB = await newEmployee(request, `乙 ${stamp}`)

  const aContext = await browser.newContext({ timezoneId: 'America/Los_Angeles' })
  const a = await aContext.newPage()
  await signInThroughUi(a, userA.email, userA.password)
  // 页面打开时自动报告时区
  await expect.poll(() => api<{ timeZone: string | null }>(a, 'GET', '/api/calendar/settings').then((s) => s.timeZone)).toBe(
    'America/Los_Angeles',
  )

  // 甲在个人资料里把工作时间改成周一到周六 08:30–17:30
  await a.goto('/profile')
  await a.getByRole('button', { name: '改工作时间' }).click()
  await a.locator('.work-hours label').filter({ hasText: '周六' }).click()
  await a.getByLabel('上班').fill('08:30')
  await a.getByLabel('下班').fill('17:30')
  // 没有保存按钮：改完停一下自动保存
  await expect(a.getByRole('status').filter({ hasText: '已保存' })).toBeVisible()
  // 中途可能先存过一版（只改了上班时），等最后一版存好
  await expect.poll(() => api<{ workEnd: string }>(a, 'GET', '/api/calendar/settings').then((s) => s.workEnd)).toBe('17:30')
  await shot(a, 'availability-profile')

  // 甲正在开一个会（开始于 10 分钟前，50 分钟后结束）
  const start = new Date(Date.now() - 10 * 60_000)
  const end = new Date(Date.now() + 50 * 60_000)
  await api(a, 'POST', '/api/calendar/events', {
    title: '周会',
    start: start.toISOString(),
    end: end.toISOString(),
    allDay: false,
    timeZone: 'America/Los_Angeles',
    recurrence: 'none',
    reminderMinutes: null,
    online: false,
    attendeeIds: [],
  })

  const bContext = await browser.newContext({ timezoneId: 'Asia/Kuala_Lumpur' })
  const b = await bContext.newPage()
  await signInThroughUi(b, userB.email, userB.password)
  await startChatThroughUi(b, [userA.email])
  await b.locator('.convo-title-button').click()
  const card = b.getByRole('dialog')
  const endText = new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Kuala_Lumpur',
  }).format(end)
  await expect(card.getByText(`忙碌 · ${endText} 结束`)).toBeVisible()
  await expect(card.getByText('工作时间：周一至周六 08:30–17:30')).toBeVisible()
  await expect(card.getByText(/当地时间 \d\d:\d\d · 比你慢 16 小时/)).toBeVisible()
  // 只给时间，不给会议标题
  await expect(card).not.toContainText('周会')
  await shot(b, 'availability-card')

  await aContext.close()
  await bContext.close()
})
