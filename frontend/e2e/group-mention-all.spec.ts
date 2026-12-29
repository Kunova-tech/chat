import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 小群里 @全部：打 @ 第一个就是它，群里的人看到高亮，动态里也有

test.use({ viewport: { width: 1280, height: 800 } })

test('group chat: @全部 is suggested first and mentions everyone', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameC = `丙 ${stamp}`
  const userA = await newEmployee(request, `甲 ${stamp}`)
  const userB = await newEmployee(request, `乙 ${stamp}`)
  const userC = await newEmployee(request, nameC)
  const a = (await newDevice(browser)).page
  const b = (await newDevice(browser)).page
  await signInThroughUi(a, userA.email, userA.password)
  await signInThroughUi(b, userB.email, userB.password)
  // 停在个人资料页，不会一收到就读掉
  await b.goto('/profile')

  await startChatThroughUi(a, [userB.email, userC.email])
  const input = a.getByPlaceholder(new RegExp(`^发消息给.*${nameC}`))
  await input.click()
  await a.keyboard.type('@')
  await expect(a.getByRole('option').first()).toContainText('通知群里的所有人')
  // 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件）
  if (process.env.E2E_SHOTS) await a.screenshot({ path: `${process.env.E2E_SHOTS}/3-group-mention-all.png` })
  await a.keyboard.press('Enter')
  await expect(input).toHaveValue('@全部 ')
  // 整句填进去：选完候选光标下一帧才归位，一个字一个字打得太快会乱
  await input.fill('@全部 开会了')
  await a.keyboard.press('Enter')
  await expect(a.locator('.msg', { hasText: '开会了' })).toBeVisible()

  await b.goto('/activity')
  await expect(b.getByRole('list', { name: '动态列表' }).getByRole('link', { name: /提到了你.*开会了/ })).toBeVisible({ timeout: 15_000 })
})
