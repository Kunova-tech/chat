import { expect, test, type Page } from '@playwright/test'
import { newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 手机上的消息手势：往右滑一条消息就回复它；点一下或长按弹出 WhatsApp 式的操作层（表情在上、菜单在下，点暗处关掉），双击只弹一条表情

const finger = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  return {
    /** 往右拖 dx 像素再松手 */
    async swipe(at: { x: number; y: number }, dx: number) {
      await send('touchStart', [at])
      const steps = 10
      for (let i = 1; i <= steps; i++) {
        await send('touchMove', [{ x: at.x + (dx * i) / steps, y: at.y + 1 }])
        await page.waitForTimeout(16)
      }
      await send('touchEnd', [])
    },
    /** 按住不动 600 毫秒再松手 */
    async press(at: { x: number; y: number }) {
      await send('touchStart', [at])
      await page.waitForTimeout(600)
      await send('touchEnd', [])
    },
  }
}

test('on a phone, swiping a message right replies to it; a tap or long-press opens the emoji bar and menu', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `滑手 ${stamp}`)
  const friendName = `滑友 ${stamp}`
  const friend = await newEmployee(request, friendName)

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')
  await startChatThroughUi(page, [friend.email])
  await expect(page.getByRole('heading', { name: friendName, level: 1 })).toBeVisible()

  const text = `滑一下回复我 ${stamp}`
  await page.getByPlaceholder(`发消息给 ${friendName}`).fill(text)
  // 手机上回车是换行，点发送键才发
  await page.getByRole('button', { name: '发送' }).click()
  // 等它发出去（发送中的那一份会被换掉）
  // 不算操作层（<dialog>）里那份气泡的拷贝：层就画在这条消息里面，关掉以后还要一会儿才拿掉
  const body = page.getByRole('log').locator('.msg:not(.is-pending)', { hasText: text })
    .locator('xpath=.//*[contains(concat(" ", @class, " "), " msg-body ")][not(ancestor::dialog)]')
  await expect(body).toBeVisible()
  await page.waitForTimeout(300)

  // 每次现量气泡的位置（发出去以后会多出「已读」等，气泡会挪一点）
  const point = async () => {
    const box = (await body.boundingBox())!
    return { x: box.x + 24, y: box.y + box.height / 2 }
  }
  const f = await finger(page)

  // 拖得不够远：什么都不发生
  await f.swipe(await point(), 30)
  await expect(page.locator('.reply-bar')).toHaveCount(0)

  // 拖过门槛：输入框上方出现「回复 …」，气泡弹回原位
  await f.swipe(await point(), 90)
  await expect(page.locator('.reply-bar')).toContainText(text)
  await expect(page.locator('.msg', { hasText: text }).first()).not.toHaveClass(/is-swiping/)
  await page.locator('.reply-bar').getByRole('button').last().click()
  await expect(page.locator('.reply-bar')).toHaveCount(0)
  // 回复条收起后聊天会往下挪一点：等它停住
  await page.waitForTimeout(400)

  // 长按：操作层里一排表情、带图标的菜单
  await f.press(await point())
  await page.waitForTimeout(300)
  const layer = page.getByRole('dialog', { name: '消息操作' })
  await expect(layer).toBeVisible()
  await expect(layer.locator('.msg-focus-bubble')).toContainText(text)
  await expect(body).toHaveCount(1)
  await expect(layer.getByRole('menuitem', { name: '回复' })).toBeVisible()
  await expect(layer.getByRole('menuitem', { name: '删除' })).toBeVisible()

  // 点暗处关掉，什么都没做
  await page.touchscreen.tap(195, 8)
  await expect(layer).toBeHidden()

  // 不用按住，点一下也出来（刚弹出来那一下里再点不算，免得连点两下又关掉）
  const at = await point()
  await page.touchscreen.tap(at.x, at.y)
  await expect(layer).toBeVisible()
  await page.waitForTimeout(400)
  await page.touchscreen.tap(195, 8)
  await expect(layer).toBeHidden()

  // 双击：只弹一条表情，不变暗、没有菜单，条在屏幕里；点一个就放上去
  const twice = async () => {
    const p = await point()
    await page.touchscreen.tap(p.x, p.y)
    await page.touchscreen.tap(p.x, p.y)
  }
  const bar = page.locator('.msg-react-bar')
  await twice()
  await expect(bar).toBeVisible()
  await page.waitForTimeout(400)
  await expect(layer).toBeHidden()
  const place = (await bar.boundingBox())!
  expect(place.x).toBeGreaterThanOrEqual(0)
  expect(place.x + place.width).toBeLessThanOrEqual(390)
  if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT })
  await bar.getByRole('button', { name: '👍' }).tap()
  await expect(bar).toHaveCount(0)
  await expect(page.getByRole('log').locator('.msg', { hasText: text }).getByRole('button', { name: /👍/ }).first()).toBeVisible()
  // 「＋」直接摊开全部表情，点暗处一次就关
  await page.waitForTimeout(300)
  await twice()
  await page.waitForTimeout(400)
  await bar.getByRole('button', { name: '更多表情' }).tap()
  await expect(layer.locator('.msg-focus-picker')).toBeVisible()
  await expect(layer.getByRole('menuitem')).toHaveCount(0)
  await page.waitForTimeout(400)
  await page.touchscreen.tap(195, 8)
  await expect(layer).toBeHidden()

  // 正在打字：第一下只收键盘，不弹操作层。这里没有真键盘，把画面压矮当作键盘弹出来了
  const box = page.getByPlaceholder(`发消息给 ${friendName}`)
  const full = page.viewportSize()!
  await box.tap()
  await expect(box).toBeFocused()
  await page.setViewportSize({ width: full.width, height: full.height - 320 })
  await page.waitForTimeout(400)
  const typing = await point()
  await page.touchscreen.tap(typing.x, typing.y)
  await expect(box).not.toBeFocused()
  await page.waitForTimeout(400)
  await expect(layer).toBeHidden()
  await page.setViewportSize(full)
  await page.waitForTimeout(400)

  // 再长按，点另一个表情：气泡下面多出这一个（👍 前面双击时放过了，再点是取消）
  await f.press(await point())
  await expect(layer).toBeVisible()
  await layer.getByRole('button', { name: '❤️' }).click()
  await expect(layer).toBeHidden()
  await expect(page.getByRole('log').locator('.msg', { hasText: text }).getByRole('button', { name: /❤️/ }).first()).toBeVisible()

  await context.close()
})

test('on a phone, a picture and a file take a double tap too; one tap still opens them', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `双击 ${stamp}`)
  const friendName = `图友 ${stamp}`
  const friend = await newEmployee(request, friendName)
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')
  await startChatThroughUi(page, [friend.email])
  await expect(page.getByRole('heading', { name: friendName, level: 1 })).toBeVisible()

  const photo = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } })
  const sendFile = async (name: string, mimeType: string, buffer: Buffer) => {
    await page.locator('input[type="file"]:not([accept])').setInputFiles({ name, mimeType, buffer })
    // 发图预览刚打开的那一下点发送不算（防连点），等一下
    await page.waitForTimeout(800)
    await page.getByRole('button', { name: '发送', exact: true }).last().click()
  }
  const sent = page.getByRole('log').locator('.msg:not(.is-pending)')
  await sendFile('a.png', 'image/png', photo)
  const picture = sent.locator('.attachment-image')
  await expect(picture).toBeVisible()
  await sendFile('b.txt', 'text/plain', Buffer.from('hello'))
  const file = sent.locator('a.attachment-file')
  await expect(file).toBeVisible()
  await page.waitForTimeout(500)

  const tap = async (target: typeof file, times: number) => {
    const box = (await target.boundingBox())!
    for (let i = 0; i < times; i++) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  }
  const bar = page.locator('.msg-react-bar')
  const viewer = page.locator('dialog.viewer[open]')
  let downloads = 0
  page.on('download', () => downloads++)

  for (const target of [picture, file]) {
    await tap(target, 2)
    await expect(bar).toBeVisible()
    await page.waitForTimeout(700)
    await expect(viewer).toHaveCount(0)
    expect(downloads).toBe(0)
    if (process.env.E2E_SHOT && target === picture) await page.screenshot({ path: process.env.E2E_SHOT })
    await bar.getByRole('button', { name: '👍' }).tap()
    await expect(bar).toHaveCount(0)
    await expect(sent.locator('.reaction')).toHaveCount(target === picture ? 1 : 2)
    await page.waitForTimeout(400)
  }

  const download = page.waitForEvent('download')
  await tap(file, 1)
  expect((await download).suggestedFilename()).toBe('b.txt')
  await tap(picture, 1)
  await expect(viewer).toBeVisible()
  await context.close()
})
