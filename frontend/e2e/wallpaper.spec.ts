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
