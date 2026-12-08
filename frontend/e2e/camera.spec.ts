import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 拍照、录视频：用 Chromium 的假摄像头（playwright.config 里的 --use-fake-device-for-media-stream，画面是测试图案）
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

  // 拍照：取景 → 拍 → 用这张 → 放进附件，打一句话一起发
  await a.page.getByRole('button', { name: '拍照或录视频' }).click()
  const dialog = a.page.getByRole('dialog', { name: '拍照' })
  await expect(dialog).toBeVisible()
  const shutter = dialog.getByRole('button', { name: '拍', exact: true })
  await expect(shutter).toBeEnabled({ timeout: 10_000 })
  if (process.env.E2E_SHOTS) await a.page.screenshot({ path: 'test-results/camera-photo.png' })
  await shutter.click()
  await dialog.getByRole('button', { name: '用这张' }).click()
  await expect(dialog).toBeHidden()
  await expect(a.page.locator('.composer-file.is-done')).toHaveCount(1)
  const composer = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await composer.fill('刚拍的')
  await composer.press('Enter')
  await expect(a.page.locator('.attachment-image img')).toHaveCount(1)

  // 录视频：换到「录视频」→ 开始录 → 2 秒后停 → 用这段 → 发
  await a.page.getByRole('button', { name: '拍照或录视频' }).click()
  await dialog.getByRole('radio', { name: '录视频' }).click()
  const video = a.page.getByRole('dialog', { name: '录视频' })
  await expect(video.getByRole('button', { name: '开始录' })).toBeEnabled({ timeout: 10_000 })
  await video.getByRole('button', { name: '开始录' }).click()
  await expect(video.getByRole('status')).toContainText('0:01', { timeout: 5_000 })
  if (process.env.E2E_SHOTS) await a.page.screenshot({ path: 'test-results/camera-recording.png' })
  await a.page.waitForTimeout(1_200)
  await video.getByRole('button', { name: '停止' }).click()
  await expect(video.getByLabel('拍好的预览')).toBeVisible()
  await video.getByRole('button', { name: '用这段' }).click()
  await expect(a.page.locator('.composer-file.is-done')).toHaveCount(1, { timeout: 10_000 })
  await a.page.getByRole('button', { name: '发送', exact: true }).click()
  await expect(a.page.locator('video.attachment-video')).toHaveCount(1)

  // 对方：照片是图，视频直接能放（能读出时长，拖进度要用的 Range 也通）
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.page.locator('.attachment-image img')).toHaveCount(1)
  const player = b.page.locator('video.attachment-video')
  await expect(player).toHaveCount(1)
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

  await a.context.close()
  await b.context.close()
})
