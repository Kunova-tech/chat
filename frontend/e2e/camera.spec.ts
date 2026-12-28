import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 拍照、录视频（像 WhatsApp：点一下拍照，按住录像）：用 Chromium 的假摄像头（playwright.config 里的 --use-fake-device-for-media-stream，画面是测试图案）
test('take a photo and record a video in the chat, the other person sees and plays them', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `陈静 ${stamp}`
  const nameB = `林峰 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  // 拍照：先打一句话，点一下快门 → 发送 → 照片和这句话一起发出去
  const composer = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` }).last()
  await composer.fill('刚拍的')
  await a.page.getByRole('button', { name: '拍照或录视频' }).click()
  const dialog = a.page.getByRole('dialog', { name: '拍照或录视频' })
  await expect(dialog).toBeVisible()
  const shutter = dialog.getByRole('button', { name: '拍照（按住录视频）' })
  await expect(shutter).toBeEnabled({ timeout: 10_000 })
  await expect(dialog.getByText('点一下拍照，按住录视频')).toBeVisible()
  if (process.env.E2E_SHOTS) await a.page.screenshot({ path: 'test-results/camera-photo.png' })
  await shutter.click()
  await dialog.getByRole('button', { name: '发送' }).click()
  await expect(dialog).toBeHidden()
  // 传完自己发出去，输入框空了
  await expect(a.page.locator('.attachment-image img')).toHaveCount(1, { timeout: 10_000 })
  await expect(a.page.getByText('刚拍的')).toBeVisible()
  await expect(a.page.locator('.composer-inline')).toHaveCount(0)

  // 录视频：按住快门，录两秒多松手 → 发送
  await a.page.getByRole('button', { name: '拍照或录视频' }).click()
  await expect(shutter).toBeEnabled({ timeout: 10_000 })
  // 等编码器预热好（打开摄像头后一般一两秒）
  await a.page.waitForTimeout(3_000)
  await shutter.hover()
  await a.page.mouse.down()
  await expect(dialog.getByRole('status')).toContainText('0:01', { timeout: 5_000 })
  // 录着的时候下面的说明收起来（没有「往上滑锁定」了）
  await expect(dialog.getByText('点一下拍照，按住录视频')).toBeHidden()
  if (process.env.E2E_SHOTS) await a.page.screenshot({ path: 'test-results/camera-recording.png' })
  await a.page.waitForTimeout(1_200)
  await a.page.mouse.up()
  await expect(dialog.getByLabel('拍好的预览')).toBeVisible()
  // 预览有自己的播放键和进度条
  await expect(dialog.getByRole('button', { name: '播放' })).toBeVisible()
  if (process.env.E2E_SHOTS) await a.page.screenshot({ path: 'test-results/camera-review.png' })
  await dialog.getByRole('button', { name: '发送' }).click()
  await expect(a.page.locator('video.attachment-video')).toHaveCount(1, { timeout: 10_000 })

  // 对方：照片是图，视频直接能放（能读出时长，拖进度要用的 Range 也通）。
  // 后端装了 ffmpeg 时消息里是截好的封面图，没有 video；播放在下面的整屏看里测
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.page.locator('.attachment-image img')).toHaveCount(1)
  const player = b.page.locator('video.attachment-video')
  await expect(player.or(b.page.locator('img.attachment-video'))).toHaveCount(1)
  if (await player.count()) {
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1)
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => Number.isFinite(v.duration) && v.duration > 1),
      { timeout: 10_000 }).toBe(true)
    // 有画面（Edge 录的 mp4 曾经只有声音）
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 10_000 }).toBeGreaterThan(0)
    await player.evaluate((v: HTMLVideoElement) => {
      v.muted = true
      return v.play()
    })
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 })
      .toBeGreaterThan(0.8)
    if (process.env.E2E_SHOTS) await b.page.screenshot({ path: 'test-results/camera-received.png' })

    await player.evaluate((v: HTMLVideoElement) => v.pause())
  }

  // 点视频封面：整屏看（和照片一起左右翻），点开的视频直接播，有自己的进度条
  await b.page.getByRole('button', { name: /^播放视频：/ }).click()
  const viewer = b.page.getByRole('dialog', { name: '图片和视频' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('slider', { name: '播放进度' })).toBeVisible()
  const big = viewer.locator('video.viewer-video')
  await big.evaluate((v: HTMLVideoElement) => {
    v.muted = true
  })
  await expect.poll(() => big.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.3)
  await expect.poll(() => big.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 10_000 }).toBeGreaterThan(0)
  // 往前翻到照片（看视频时左右键是倒退、快进）
  await b.page.keyboard.press('Shift+P')
  await expect(viewer.getByRole('img', { name: /\.(jpg|png|webp)$/ })).toBeVisible()
  if (process.env.E2E_SHOTS) await b.page.screenshot({ path: 'test-results/camera-viewer.png' })

  await a.context.close()
  await b.context.close()
})
