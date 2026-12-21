import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi } from './helpers'

// 「我的笔记」：跟自己聊天。电脑上点列表里的那一行建好、发一句话和一张图；另一台设备（手机宽度）上马上看得到，
// 没有未读数；别人看不到。

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

const NOTES_BOX = '记点什么，或者把图片、文件发给自己'

// 1×1 的 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

test('notes to self: create from the list, send text and a photo, see it on another device', async ({ browser, request }) => {
  const stamp = Date.now()
  const user = await newEmployee(request, `笔记 ${stamp}`)
  const other = await newEmployee(request, `别人 ${stamp}`)

  const a = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage()
  const b = (await newDevice(browser)).page
  await signInThroughUi(a, user.email, user.password)
  await signInThroughUi(phone, user.email, user.password)
  await signInThroughUi(b, other.email, other.password)

  // 还没建过：「最近」最上面有一行占位的
  await a.goto('/chat')
  const row = a.getByRole('button', { name: /我的笔记/ })
  await expect(row).toBeVisible()
  await shot(a, 'notes-1-list-placeholder')
  await row.click()
  await expect(a).toHaveURL(/\/chat\/c\/[0-9a-f-]+$/)
  const notesUrl = new URL(a.url()).pathname
  await expect(a.getByRole('heading', { name: '我的笔记' })).toBeVisible()
  await expect(a.getByText('只有你看得到')).toBeVisible()
  await expect(a.getByRole('button', { name: '语音通话' })).toHaveCount(0)
  await shot(a, 'notes-2-empty')

  const text = `买牛奶 ${stamp}`
  const box = a.getByRole('combobox', { name: NOTES_BOX }).last()
  await box.click()
  await box.pressSequentially(text)
  await a.keyboard.press('Enter')
  await expect(a.locator('.msg', { hasText: text })).toBeVisible()
  // 自己发给自己没有「已发送 / 已读」
  await expect(a.locator('.msg', { hasText: text }).getByText(/已读|已发送/)).toHaveCount(0)

  // 发一张图给自己：电脑上选好图先打开发图预览（像 WhatsApp 网页版），在说明框里回车发出去
  const chooser = a.waitForEvent('filechooser')
  await a.getByRole('button', { name: '添加文件' }).click()
  await (await chooser).setFiles({ name: `photo-${stamp}.png`, mimeType: 'image/png', buffer: PNG })
  await expect(a.locator('.composer-inline.is-done')).toHaveCount(1)
  await a.getByRole('textbox', { name: '添加说明…' }).press('Enter')
  await expect(a.locator('.composer-inline')).toHaveCount(0)
  await expect(a.locator('.msg-scroll .attachment-image img').first()).toBeVisible({ timeout: 15_000 })

  // 列表里变成普通的一行：最后一句没有「你：」，占位的那一行没了
  const link = a.locator('.convo-list a.convo-item', { hasText: '我的笔记' })
  await expect(link).toBeVisible()
  await expect(a.getByRole('button', { name: /我的笔记/ })).toHaveCount(0)
  await expect(link.locator('.convo-preview-who')).toHaveCount(0)
  await shot(a, 'notes-3-desktop-sent')

  // 右上角 ⋯：没有通知选项（本来就不提醒），有置顶、清空、删除
  await a.locator('.convo-head').getByRole('button', { name: '更多操作' }).click()
  const menu = a.getByRole('menu', { name: '更多操作' })
  await expect(menu.getByRole('menuitem', { name: /置顶/ })).toBeVisible()
  await expect(menu.getByText('所有消息')).toHaveCount(0)
  await shot(a, 'notes-3b-menu')
  await a.keyboard.press('Escape')

  // 另一台设备（手机宽度）：列表里有，没有未读数，点开看得到刚才的字和图
  await phone.goto('/chat')
  const phoneRow = phone.locator('a.convo-item', { hasText: '我的笔记' })
  await expect(phoneRow).toBeVisible()
  await expect(phoneRow.locator('.convo-badge')).toHaveCount(0)
  await shot(phone, 'notes-4-phone-list')
  await phoneRow.click()
  await expect(phone.locator('.msg', { hasText: text })).toBeVisible()
  await expect(phone.locator('.msg-scroll .attachment-image img').first()).toBeVisible()
  await shot(phone, 'notes-5-phone-open')

  // 手机上再发一句，电脑上马上出现
  const fromPhone = `从手机发的 ${stamp}`
  const phoneBox = phone.getByRole('combobox', { name: NOTES_BOX }).last()
  await phoneBox.click()
  await phoneBox.pressSequentially(fromPhone)
  await phone.getByRole('button', { name: '发送' }).click()
  await expect(a.locator('.msg', { hasText: fromPhone })).toBeVisible({ timeout: 5_000 })

  // 别人：列表里只有自己的占位行，直接开地址是找不到
  await b.goto(notesUrl)
  await expect(b.getByText(text)).toHaveCount(0)
  await b.goto('/chat')
  await expect(b.locator('a.convo-item', { hasText: '我的笔记' })).toHaveCount(0)
})
