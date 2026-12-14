import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi } from './helpers'

// 「设置 → 通知 → 声音」：选的提示音、铃声存在服务器上，刷新以后还在；改免打扰不会把声音改回去
test('sound choices are saved with the account', async ({ browser, request }) => {
  const user = await newEmployee(request, `声音 ${Date.now()}`)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, user.email, user.password)
  await a.page.goto('/settings/notifications')

  const sounds = a.page.getByRole('region', { name: '声音' })
  await sounds.getByRole('button', { name: /^消息提示音/ }).click()
  await a.page.getByRole('option', { name: '水滴' }).click()
  await sounds.getByRole('button', { name: /^来电铃声/ }).click()
  await a.page.getByRole('option', { name: '关' }).click()
  // 关了的不能试听
  await expect(sounds.getByRole('button', { name: '试听来电铃声' })).toBeDisabled()

  // 再改一下免打扰：它保存时不带声音，声音不变
  await a.page.getByRole('switch', { name: /每天定时免打扰/ }).click()
  await expect(a.page.getByText('已保存')).toBeVisible()

  await a.page.reload()
  await expect(sounds.getByRole('button', { name: /^消息提示音/ })).toContainText('水滴')
  await expect(sounds.getByRole('button', { name: /^来电铃声/ })).toContainText('关')
  if (process.env.E2E_SHOTS) await sounds.screenshot({ path: 'test-results/sounds-settings.png' })
})
