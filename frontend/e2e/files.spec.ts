import { expect, test } from '@playwright/test'
import { api, newDevice, newEmployee, signInThroughUi } from './helpers'

// 1×1 的 PNG
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test('send a picture and a file, then find them with search', async ({ browser, request }) => {
  // 两个人都是新申请的员工（都在 kunzz 里），名字带时间戳
  const stamp = Date.now()
  const nameA = `赵磊 ${stamp}`
  const nameB = `孙悦 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  await expect(a.page.getByRole('heading', { name: `欢迎，${nameA}` })).toBeVisible()
  const team = await api<{ id: string }>(a.page, 'POST', '/api/teams', { name: '文件团队' })
  const invite = await api<{ url: string }>(a.page, 'POST', `/api/teams/${team.id}/invites`, { role: 'member', expiresInHours: 24 })

  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await expect(b.page.getByRole('heading', { name: `欢迎，${nameB}` })).toBeVisible()
  await api(b.page, 'POST', `/api/invites/${invite.url.split('/invite/')[1]}/accept`)

  for (const device of [a, b]) {
    await device.page.goto(`/t/${team.id}`)
    await device.page.locator('.convo-item').first().click()
    await expect(device.page.getByRole('heading', { name: '综合', level: 1 })).toBeVisible()
  }

  // 赵磊选两个文件：一张图、一份文档。先传，传完才能发
  const chooser = a.page.waitForEvent('filechooser')
  await a.page.getByRole('button', { name: '添加文件' }).click()
  await (await chooser).setFiles([
    { name: 'pixel.png', mimeType: 'image/png', buffer: PIXEL },
    { name: '季度计划.txt', mimeType: 'text/plain', buffer: Buffer.from('Q4 plan') },
  ])
  const chips = a.page.locator('.composer-file')
  await expect(chips).toHaveCount(2)
  await expect(a.page.locator('.composer-file.is-done')).toHaveCount(2)
  const composer = a.page.getByRole('combobox', { name: '发消息到 #综合' })
  await composer.fill('设计稿和计划在这里')
  await composer.press('Enter')
  await expect(chips).toHaveCount(0)

  // 孙悦看到缩略图和文件卡片；点图看大图，Esc 关掉
  const row = b.page.locator('.msg-scroll .msg', { hasText: '设计稿和计划在这里' })
  await expect(row.locator('.attachment-image img')).toBeVisible()
  await expect(row.locator('.attachment-file')).toContainText('季度计划.txt')
  await expect(row.locator('.attachment-file')).toHaveAttribute('href', /\/api\/files\/.+\?download=true/)
  await row.getByRole('button', { name: '查看大图：pixel.png' }).click()
  const viewer = b.page.getByRole('dialog', { name: '图片' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('link', { name: '下载' })).toBeVisible()
  await b.page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)

  // 孙悦搜「计划」：正文和文件名都能搜到，点结果跳回那条消息
  await b.page.keyboard.press('Control+k')
  await expect(b.page.getByRole('heading', { name: '搜索', level: 1 })).toBeVisible()
  await b.page.getByRole('searchbox', { name: '搜索消息和文件名' }).fill('计划')
  await b.page.keyboard.press('Enter')
  const result = b.page.locator('.search-result').first()
  await expect(result).toContainText('设计稿和计划在这里')
  await expect(result.locator('mark').first()).toHaveText('计划')
  await result.click()
  await expect(b.page.getByRole('heading', { name: '综合', level: 1 })).toBeVisible()
  await expect(b.page).not.toHaveURL(/m=/)
  await expect(row).toBeInViewport()
})
