import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi } from './helpers'

// 日历：甲在日历里新建一个事件、邀请乙；乙的日历里出现这个事件，点「参加」；甲那边马上看到乙参加了（WebSocket 推送，不用刷新）。

const pad = (n: number) => String(n).padStart(2, '0')

test('calendar: a colleague is invited, accepts, and the organizer sees the answer', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const title = `评审会 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const now = new Date()
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

  // 1. 甲新建事件：今天上午 9 点，邀请乙
  const a = await newDevice(browser)
  await a.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(a.page, userA.email, userA.password)
  await a.page.goto('/calendar')
  await a.page.getByRole('button', { name: '新建事件' }).click()
  const form = a.page.getByRole('dialog', { name: '新建事件' })
  await form.getByLabel('标题').fill(title)
  await form.getByLabel('开始日期', { exact: true }).fill(today)
  await form.getByLabel('开始时间', { exact: true }).fill('09:00')
  await form.getByLabel('结束时间', { exact: true }).fill('10:00')
  await form.getByLabel('邀请同事').fill(userB.email)
  await form.getByRole('button', { name: userB.email }).click()
  await form.getByRole('button', { name: '发送邀请' }).click()
  await expect(form).toBeHidden()
  // 日历里和左边「今天」列表里各有一个
  await expect(a.page.getByRole('button', { name: new RegExp(title) }).first()).toBeVisible()

  // 2. 乙的日历里有这个事件（没回复的邀请，虚线），打开详情点「参加」
  const b = await newDevice(browser)
  await b.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(b.page, userB.email, userB.password)
  await b.page.goto('/calendar')
  const block = b.page.locator('.cal-ev-open', { hasText: title })
  await expect(block).toBeVisible()
  await expect(b.page.locator('.cal-ev.cal-tone-pending')).toHaveCount(1)
  await block.click()
  const details = b.page.getByRole('dialog', { name: title })
  await expect(details).toContainText(nameA)
  await details.getByRole('button', { name: '参加', exact: true }).click()
  await expect(details.getByRole('button', { name: '参加', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // 3. 甲打开详情，乙那一行写着「参加」
  await a.page.getByRole('button', { name: new RegExp(title) }).click()
  const organizerView = a.page.getByRole('dialog', { name: title })
  await expect(organizerView.locator('.cal-attendees li', { hasText: nameB })).toContainText('参加')
})
