import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 聊天背景：没选过是办公涂鸦；在设置里选一套，聊天马上换，另一台设备也跟着换；「不要图案」就没有

test('the chat background follows the account to other devices', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `背景 ${stamp}`)
  const friend = await newEmployee(request, `背景友 ${stamp}`)

  const phone = await newDevice(browser)
  await signInThroughUi(phone.page, me.email, me.password)
  await phone.page.goto('/chat')
  await startChatThroughUi(phone.page, [friend.email])
  const chat = phone.page.locator('.convo')
  await expect(chat).toHaveClass(/is-doodle/)

  const desk = await newDevice(browser)
  await signInThroughUi(desk.page, me.email, me.password)
  await desk.page.goto('/settings/appearance')
  await expect(desk.page.getByRole('radio', { name: '办公涂鸦' })).toBeChecked()

  await desk.page.getByText('星空', { exact: true }).click()
  await expect(chat).toHaveClass(/is-stars/)

  await desk.page.getByText('不要图案', { exact: true }).click()
  await expect(chat).not.toHaveClass(/wallpaper/)
  await desk.page.reload()
  await expect(desk.page.getByRole('radio', { name: '不要图案' })).toBeChecked()

  await phone.context.close()
  await desk.context.close()
})

test('my own picture as the chat background, on every device', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `图片背景 ${stamp}`)
  const friend = await newEmployee(request, `图片背景友 ${stamp}`)
  const phone = await newDevice(browser)
  await signInThroughUi(phone.page, me.email, me.password)
  await phone.page.goto('/chat')
  await startChatThroughUi(phone.page, [friend.email])
  const chat = phone.page.locator('.convo')

  const desk = await newDevice(browser)
  await signInThroughUi(desk.page, me.email, me.password)
  await desk.page.goto('/settings/appearance')
  await desk.page.locator('input[type=file][aria-label="上传图片"]').setInputFiles('public/icons/apple-touch-icon.png')
  await expect(desk.page.getByRole('radio', { name: '我的图片' })).toBeChecked()

  // 另一台设备马上换上，图片真的打得开
  await expect(chat).toHaveClass(/is-photo/)
  const background = await chat.evaluate((el) => getComputedStyle(el).backgroundImage)
  const url = /\/api\/me\/wallpaper\/[0-9a-f]+/.exec(background)![0]
  expect((await phone.page.request.get(url)).status()).toBe(200)

  // 对方正在输入：小胶囊完整，字没被切掉
  const other = await newDevice(browser)
  await signInThroughUi(other.page, friend.email, friend.password)
  await other.page.goto(phone.page.url())
  await other.page.locator('.composer-editor').click()
  await other.page.keyboard.type('在吗')
  const pill = phone.page.locator('.typing-line-pill')
  await expect(pill).toBeVisible()
  expect(await pill.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  if (process.env.SHOT) await phone.page.screenshot({ path: process.env.SHOT })
  await other.context.close()

  // 换成星空再换回来，不用重新上传
  await desk.page.getByText('星空', { exact: true }).click()
  await expect(chat).toHaveClass(/is-stars/)
  await desk.page.getByText('我的图片', { exact: true }).click()
  await expect(chat).toHaveClass(/is-photo/)

  await desk.page.getByRole('button', { name: '删除图片' }).click()
  await expect(chat).toHaveClass(/is-doodle/)
  await phone.context.close()
  await desk.context.close()
})
