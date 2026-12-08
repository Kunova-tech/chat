import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 语音消息：用 Chromium 的假麦克风（playwright.config 里的 --use-fake-device-for-media-stream，放的是提示音）
test('record a voice message on the computer and the other person plays it', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `周敏 ${stamp}`
  const nameB = `吴昊 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  // 输入框没字时右边是麦克风；打了字就变回发送
  const composer = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await composer.fill('你好')
  await expect(a.page.getByRole('button', { name: '录语音' })).toBeHidden()
  await composer.fill('')

  // 录一段：红点、计时，录音时输入框藏起来
  await a.page.getByRole('button', { name: '录语音' }).click()
  await expect(a.page.locator('.voice-recording-time')).toHaveText(/0:0[1-9]/, { timeout: 5_000 })
  await expect(composer).toBeHidden()
  if (process.env.E2E_SHOTS) await a.page.screenshot({ path: 'test-results/voice-recording.png' })
  await a.page.waitForTimeout(1_200)
  await a.page.getByRole('button', { name: '发送语音' }).click()

  // 自己这边出现播放条，输入框回来
  const mine = a.page.locator('.voice-player')
  await expect(mine).toHaveCount(1)
  await expect(composer).toBeVisible()
  await expect(mine.locator('.voice-time')).toHaveText(/^0:0[2-4]$/)

  // 对方：聊天里也是播放条，点播放能放（进度在走），放完回到总时长
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  const theirs = b.page.locator('.voice-player')
  await expect(theirs).toHaveCount(1)
  if (process.env.E2E_SHOTS) await b.page.screenshot({ path: 'test-results/voice-message.png' })
  await theirs.getByRole('button', { name: '播放语音' }).click()
  await expect(theirs).toHaveClass(/is-playing/)
  await expect(theirs.locator('.voice-wave span.is-played').first()).toBeVisible({ timeout: 5_000 })
  await theirs.getByRole('button', { name: '暂停' }).click()
  await expect(theirs).toHaveClass(/is-paused/)

  // 点垃圾桶不发
  await a.page.getByRole('button', { name: '录语音' }).click()
  await expect(a.page.locator('.voice-recording')).toBeVisible()
  await a.page.getByRole('button', { name: '不发了' }).click()
  await expect(a.page.locator('.voice-recording')).toBeHidden()
  await a.page.waitForTimeout(500)
  await expect(mine).toHaveCount(1)

  await a.context.close()
  await b.context.close()
})

test('on a phone: hold to talk, let go to send, slide up to cancel', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `郑雪 ${stamp}`
  const nameB = `冯涛 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const desk = await newDevice(browser)
  await signInThroughUi(desk.page, userA.email, userA.password)
  await startChatThroughUi(desk.page, [userB.email])
  await desk.page.getByRole('combobox', { name: `发消息给 ${nameB}` }).fill('手机上回个语音')
  await desk.page.keyboard.press('Enter')

  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
  const p = await phone.newPage()
  await signInThroughUi(p, userB.email, userB.password)
  await p.getByRole('link', { name: new RegExp(nameA) }).first().click()
  await expect(p.locator('.msg-scroll').getByText('手机上回个语音')).toBeVisible()

  const mic = p.getByRole('button', { name: '按住说话' })
  const box = (await mic.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2

  // 按住：提示「松手发送，上滑取消」；按着 1.5 秒后松手 → 发出去
  await p.mouse.move(x, y)
  await p.mouse.down()
  await expect(p.getByText('松手发送，上滑取消')).toBeVisible()
  await expect(p.locator('.voice-recording-time')).toHaveText(/0:0[1-9]/, { timeout: 5_000 })
  if (process.env.E2E_SHOTS) await p.screenshot({ path: 'test-results/voice-phone-holding.png' })
  await p.waitForTimeout(600)
  await p.mouse.up()
  await expect(p.locator('.voice-player')).toHaveCount(1)
  if (process.env.E2E_SHOTS) await p.screenshot({ path: 'test-results/voice-phone-sent.png' })
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // 按住、往上滑：提示变「松手取消」，松手什么也不发
  await p.mouse.move(x, y)
  await p.mouse.down()
  await expect(p.locator('.voice-recording-time')).toHaveText(/0:0[1-9]/, { timeout: 5_000 })
  await p.mouse.move(x, y - 120, { steps: 4 })
  await expect(p.getByText('松手取消')).toBeVisible()
  await p.mouse.up()
  await expect(p.locator('.voice-recording')).toBeHidden()
  await p.waitForTimeout(500)
  await expect(p.locator('.voice-player')).toHaveCount(1)

  // 电脑上的对方收到
  await expect(desk.page.locator('.voice-player')).toHaveCount(1)

  await phone.close()
  await desk.context.close()
})
