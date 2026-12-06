import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi } from './helpers'

// 像 Teams 一样：在搜索里输入同事的名字就能找到他，点一下开私聊，不用先进「新聊天」

test('search a colleague by name and start a chat from the result', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `赵敏 ${stamp}`
  const nameB = `周芷若 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)

  // 赵敏在搜索页搜周芷若的名字：「同事」里有她（带邮箱），点了直接进私聊
  await a.page.goto('/search')
  const box = a.page.getByRole('searchbox', { name: '搜索同事、消息和文件名' })
  await box.fill(nameB)
  await box.press('Enter')
  const people = a.page.getByRole('region', { name: '同事' })
  const result = people.getByRole('button', { name: new RegExp(nameB) })
  await expect(result).toContainText(userB.email)
  await result.click()
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  // 发一句话，周芷若的聊天列表里出现这个聊天，打开能看到
  const composer = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await composer.fill('从搜索里找到你了')
  await composer.press('Enter')
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.page.locator('.msg-scroll .msg', { hasText: '从搜索里找到你了' })).toBeVisible()

  for (const device of [a, b]) await device.context.close()
})
