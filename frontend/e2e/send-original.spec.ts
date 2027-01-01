import { randomBytes } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, openFilePicker, signInThroughUi, startChatThroughUi } from './helpers'

/** 一张 1400×700 的杂色 PNG（约 3 MB）：大过 512 KB，服务器会做压缩版，才有「原图」 */
function bigPng() {
  const width = 1400
  const height = 700
  const row = width * 3 + 1
  const raw = randomBytes(row * height)
  // 每行第一个字节是滤镜：不用
  for (let y = 0; y < height; y++) raw[y * row] = 0
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    let crc = 0xffffffff
    for (const b of body) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8)
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

const shot = (page: Page, name: string) =>
  process.env.E2E_SHOTS ? page.screenshot({ path: `test-results/send-original-${name}.png` }) : undefined

// 「原图」：默认 7 天后只留压缩版，勾上了随消息一起告诉服务器一直保留（ADR-0045）
test('choose to keep the original of a photo, the next one goes back to the default', async ({ browser, request }) => {
  const stamp = Date.now()
  const userA = await newEmployee(request, `陈静 ${stamp}`)
  const nameB = `林峰 ${stamp}`
  const userB = await newEmployee(request, nameB)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  await startChatThroughUi(a.page, [userB.email])
  const photo = { name: 'photo.png', mimeType: 'image/png', buffer: bigPng() }
  const original = a.page.getByRole('checkbox', { name: '原图', exact: true }).last()
  const send = a.page.getByRole('button', { name: '发送' }).last()
  const sent = () => a.page.waitForRequest((r) => r.method() === 'POST' && /\/conversations\/[^/]+\/messages$/.test(r.url()))

  const pick = async () => {
    const chooser = a.page.waitForEvent('filechooser')
    await openFilePicker(a.page)
    await (await chooser).setFiles(photo)
    await expect(original).toBeVisible()
  }
  await pick()
  await expect(original).toHaveAttribute('aria-checked', 'false')
  await shot(a.page, 'off')
  await original.click()
  await expect(original).toHaveAttribute('aria-checked', 'true')
  await shot(a.page, 'on')
  // 勾了，光标还在说明框里
  await expect(a.page.getByRole('textbox', { name: '添加说明…' })).toBeFocused()
  const first = sent()
  await a.page.waitForTimeout(600)
  await send.click()
  expect((await first).postDataJSON().keepOriginals).toBe(true)
  await expect(a.page.locator('.attachment-image img')).toHaveCount(1, { timeout: 10_000 })

  // 手机上：选好图直接打开发图预览，开关在说明框上面；上一条选过的不带过来
  await a.page.setViewportSize({ width: 390, height: 800 })
  await a.page.locator('input[type=file][accept*="image"]').first().setInputFiles(photo)
  await expect(original).toBeVisible()
  await expect(original).toHaveAttribute('aria-checked', 'false')
  await a.page.waitForTimeout(600)
  await shot(a.page, 'phone-preview')
  if (process.env.E2E_SHOTS) {
    await original.click()
    await shot(a.page, 'phone-preview-on')
    await original.click()
    await a.page.keyboard.press('Escape')
    await a.page.waitForTimeout(400)
    await shot(a.page, 'phone-strip')
    await a.page.setViewportSize({ width: 1280, height: 720 })
    await a.page.emulateMedia({ colorScheme: 'dark' })
    await a.page.waitForTimeout(600)
    await shot(a.page, 'dark-strip')
    await a.page.emulateMedia({ colorScheme: 'light' })
    await original.click()
    await a.page.waitForTimeout(600)
    await shot(a.page, 'light-strip')
    await original.click()
  }
  const second = sent()
  await send.click()
  expect((await second).postDataJSON().keepOriginals).toBeUndefined()
})
