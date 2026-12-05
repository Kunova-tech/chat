import { expect, test, type Page } from '@playwright/test'
import { api, newDevice, newEmployee, signInThroughUi } from './helpers'

// 头像照片：在真的浏览器里选图、裁剪、上传，同团队的人看到照片；删除后退回缩写。
// 截图放在 test-results/avatar-*.png，方便看裁剪弹窗和头像的实际样子。

/** 在页面里用 canvas 画一张 900×600 的 PNG（左红右蓝），当作要上传的照片 */
async function makePhoto(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 600
    const g = canvas.getContext('2d')!
    g.fillStyle = '#d33'
    g.fillRect(0, 0, 450, 600)
    g.fillStyle = '#36c'
    g.fillRect(450, 0, 450, 600)
    return canvas.toDataURL('image/png')
  })
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

test('upload, crop and remove an avatar photo', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `钱多 ${stamp}`
  const nameB = `李想 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.username, userA.password)
  const team = await api<{ id: string }>(a.page, 'POST', '/api/teams', { name: '头像团队' })
  const invite = await api<{ url: string }>(a.page, 'POST', `/api/teams/${team.id}/invites`, { role: 'member', expiresInHours: 24 })
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.username, userB.password)
  await api(b.page, 'POST', `/api/invites/${invite.url.split('/invite/')[1]}/accept`)
  await b.page.goto(`/t/${team.id}/members`)
  await expect(b.page.getByText(nameA)).toBeVisible()

  // 钱多在个人资料里选照片 → 裁剪弹窗 → 保存
  await a.page.goto('/profile')
  const photo = await makePhoto(a.page)
  const chooser = a.page.waitForEvent('filechooser')
  await a.page.getByRole('button', { name: '上传照片' }).click()
  await (await chooser).setFiles({ name: 'me.png', mimeType: 'image/png', buffer: photo })
  const dialog = a.page.getByRole('dialog', { name: '调整头像照片' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('照片位置')).toBeVisible()
  await a.page.screenshot({ path: 'test-results/avatar-crop.png' })
  // 键盘缩放一下，再保存
  await dialog.getByLabel('照片位置').focus()
  await a.page.keyboard.press('+')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })

  // 自己的头像变成照片，图片真的加载出来（256×256）
  const own = a.page.locator('.profile-card img.avatar-photo')
  await expect(own).toBeVisible()
  await expect.poll(() => own.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256)
  await a.page.screenshot({ path: 'test-results/avatar-profile.png' })

  // 同团队的李想不用刷新，成员页上的头像就换成照片（user.updated）
  const seen = b.page.locator('img.avatar-photo').first()
  await expect(seen).toBeVisible({ timeout: 5_000 })
  await expect.poll(() => seen.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256)
  await b.page.screenshot({ path: 'test-results/avatar-teammate.png' })

  // 删除要先确认；删完退回缩写
  await a.page.getByRole('button', { name: '删除照片' }).click()
  const confirm = a.page.getByRole('dialog', { name: '删除头像照片？' })
  await confirm.getByRole('button', { name: '确认删除' }).click()
  await expect(a.page.locator('.profile-card img.avatar-photo')).toHaveCount(0)
  await expect(b.page.locator('img.avatar-photo')).toHaveCount(0, { timeout: 5_000 })

  await a.context.close()
  await b.context.close()
})
