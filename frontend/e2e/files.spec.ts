import { expect, test } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi, openFilePicker } from './helpers'

// 1×1 的 PNG
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test('send a picture and a file, then find them with search', async ({ browser, request }) => {
  // 两个人都是管理员新加的员工（都在 kunzz 里），名字带时间戳
  const stamp = Date.now()
  const nameA = `赵磊 ${stamp}`
  const nameB = `孙悦 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  // 两人都不在团队里：赵磊点「新聊天」找孙悦，在私聊里发文件；孙悦的聊天列表里自己冒出来
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.page.getByRole('heading', { name: nameA, level: 1 })).toBeVisible()

  // 赵磊选两个文件：一张图、一份文档。选好马上开始传（传完前也能点发送，传完自动发；这里等传完再发）
  const chooser = a.page.waitForEvent('filechooser')
  await openFilePicker(a.page)
  await (await chooser).setFiles([
    { name: 'pixel.png', mimeType: 'image/png', buffer: PIXEL },
    { name: '季度计划.txt', mimeType: 'text/plain', buffer: Buffer.from('Q4 plan') },
  ])
  // 图片插在输入框里（字从图片处断开，前后各一段），文档放在上面的文件卡片里
  const inline = a.page.locator('.composer-inline')
  const chips = a.page.locator('.composer-file')
  await expect(a.page.locator('.composer-inline.is-done')).toHaveCount(1)
  await expect(a.page.locator('.composer-file.is-done')).toHaveCount(1)
  // 电脑上选好图先打开发图预览（像 WhatsApp 网页版）盖住输入框：字写在预览下面的说明框里，回车一起发
  const caption = a.page.getByRole('textbox', { name: '添加说明…' })
  await caption.click()
  await caption.pressSequentially('设计稿和计划在这里')
  await caption.press('Enter')
  await expect(chips).toHaveCount(0)
  await expect(inline).toHaveCount(0)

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

  // 孙悦在全局搜索里搜「计划」：正文和文件名都能搜到，点结果跳回那条消息
  // Ctrl K 跳到顶栏的搜索框，回车去搜索页
  await b.page.keyboard.press('Control+k')
  await b.page.getByRole('combobox', { name: '搜索同事、消息和文件名' }).fill('计划')
  await b.page.keyboard.press('Enter')
  await expect(b.page.getByRole('heading', { name: '搜索', level: 1 })).toBeVisible()
  const result = b.page.locator('.search-result').first()
  await expect(result).toContainText('设计稿和计划在这里')
  await expect(result.locator('mark').first()).toHaveText('计划')
  await result.click()
  await expect(b.page.getByRole('heading', { name: nameA, level: 1 })).toBeVisible()
  await expect(b.page).not.toHaveURL(/m=/)
  await expect(row).toBeInViewport()
})

test('right-click a picture: copy it, paste it, type and press Enter once', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `周敏 ${stamp}`
  const nameB = `吴涛 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const { context, page } = await newDevice(browser)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signInThroughUi(page, userA.email, userA.password)
  await startChatThroughUi(page, [userB.email])
  await expect(page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  // 选一张图：预览一打开光标就在说明框里，直接打字、回车一次就发出去
  const chooser = page.waitForEvent('filechooser')
  await openFilePicker(page)
  await (await chooser).setFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: PIXEL })
  await expect(page.getByRole('textbox', { name: '添加说明…' })).toBeFocused()
  await page.keyboard.type('第一张')
  await page.keyboard.press('Enter')
  const first = page.locator('.msg-scroll .msg:not(.is-pending)', { hasText: '第一张' })
  await expect(first).toBeVisible()

  // 看大图时右键：复制、下载。窗口拉窄了也一样
  const menu = page.getByRole('menu', { name: '图片操作' })
  const viewer = page.getByRole('dialog', { name: '图片' })
  for (const width of [1280, 700]) {
    await page.setViewportSize({ width, height: 800 })
    await first.getByRole('button', { name: '查看大图：pixel.png' }).click()
    await viewer.locator('.viewer-stage').click({ button: 'right' })
    await expect(menu.getByRole('menuitem')).toHaveText(['复制图片', '下载'])
    await menu.getByRole('menuitem', { name: '复制图片' }).click()
    await expect(viewer.getByRole('status').filter({ hasText: '图片已复制' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // 贴回输入框，打字、回车一次：又发出一张
  await page.getByPlaceholder(`发消息给 ${nameB}`).click()
  await page.keyboard.press('Control+v')
  await expect(page.getByRole('textbox', { name: '添加说明…' })).toBeFocused()
  await page.keyboard.type('第二张')
  await page.keyboard.press('Enter')
  await expect(page.locator('.msg-scroll .msg:not(.is-pending)', { hasText: '第二张' }).locator('.attachment-image img')).toBeVisible()
  await context.close()
})

test('each picture gets its own caption, shown under it, also after a reload', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameB = `何静 ${stamp}`
  const userA = await newEmployee(request, `林浩 ${stamp}`)
  const userB = await newEmployee(request, nameB)
  const { context, page } = await newDevice(browser)
  await signInThroughUi(page, userA.email, userA.password)
  await startChatThroughUi(page, [userB.email])
  await expect(page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  const chooser = page.waitForEvent('filechooser')
  await openFilePicker(page)
  await (await chooser).setFiles(['a.png', 'b.png'].map((name) => ({ name, mimeType: 'image/png', buffer: PIXEL })))
  // 先写第一张，点第二张的缩略图：说明框是空的、光标跟过来，直接写第二张的
  const caption = page.getByRole('textbox', { name: '添加说明…' })
  await expect(caption).toBeFocused()
  await page.keyboard.type('说明一')
  await page.locator('.send-preview').getByRole('button', { name: '查看大图：b.png' }).click()
  await expect(caption).toHaveValue('')
  await expect(caption).toBeFocused()
  await page.keyboard.type('说明二')
  await page.keyboard.press('Enter')

  const sent = page.locator('.msg-scroll .msg:not(.is-pending)')
  for (let round = 0; round < 2; round++) {
    for (const [i, words] of ['说明一', '说明二'].entries()) {
      const row = sent.filter({ hasText: words })
      await expect(row).toHaveCount(1)
      const picture = row.getByRole('button', { name: `查看大图：${'ab'[i]}.png` })
      await expect(picture).toBeVisible()
      expect((await row.locator('.msg-caption').boundingBox())!.y).toBeGreaterThan((await picture.boundingBox())!.y)
    }
    if (round === 0) await page.reload()
  }
  await context.close()
})

test('a big video goes up in parts and the other person gets all of it', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `钱明 ${stamp}`
  const nameB = `周婷 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  // 30 MB 的 mp4（以前视频最多 100 MB、文件 25 MB；超过 8 MB 的分片传）
  const video = Buffer.alloc(30 * 1024 * 1024)
  Buffer.from('\0\0\0\u0018ftypmp42', 'latin1').copy(video)
  video[video.length - 1] = 7
  const parts: string[] = []
  a.page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('/api/uploads/')) parts.push(r.url())
  })
  const chooser = a.page.waitForEvent('filechooser')
  await openFilePicker(a.page)
  await (await chooser).setFiles([{ name: 'KH总结1.0.mp4', mimeType: 'video/mp4', buffer: video }])
  await expect(a.page.locator('.composer-file.is-done, .composer-inline.is-done')).toHaveCount(1, { timeout: 30_000 })
  expect(parts.length).toBeGreaterThan(1)

  // 视频也先打开发送预览：字写在说明框里，回车一起发
  const caption = a.page.getByRole('textbox', { name: '添加说明…' })
  await caption.click()
  await caption.pressSequentially('总结视频')
  await caption.press('Enter')

  // 周婷那边收到能播的视频，下载下来一个字节不少
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  const row = b.page.locator('.msg-scroll .msg', { hasText: '总结视频' })
  const player = row.locator('video.attachment-video')
  await expect(player).toBeVisible()
  const src = await player.getAttribute('src')
  expect(src).toMatch(/\/api\/files\//)
  const download = await b.page.request.get(new URL(src!.replace(/[?#].*$/, ''), b.page.url()).toString())
  expect(download.status()).toBe(200)
  const body = await download.body()
  expect(body.length).toBe(video.length)
  expect(body[body.length - 1]).toBe(7)
})

test('a file sent in a chat only shows up under Files after saving it', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `林静 ${stamp}`
  const nameB = `何伟 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const { context, page } = await newDevice(browser)
  await signInThroughUi(page, userA.email, userA.password)
  await startChatThroughUi(page, [userB.email])
  await expect(page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  const chooser = page.waitForEvent('filechooser')
  await openFilePicker(page)
  await (await chooser).setFiles({ name: '合同.txt', mimeType: 'text/plain', buffer: Buffer.from('contract') })
  await expect(page.locator('.composer-file.is-done')).toHaveCount(1)
  await page.getByPlaceholder(`发消息给 ${nameB}`).click()
  await page.keyboard.press('Enter')
  const row = page.locator('.msg-scroll .msg:not(.is-pending)', { hasText: '合同.txt' })
  await expect(row).toBeVisible()
  const chat = page.url()

  // 只是发过：「文件」里没有
  await page.goto('/files')
  await expect(page).toHaveURL(/\/files\/drive$/)
  await expect(page.getByText('这里还没有东西', { exact: false })).toBeVisible()

  // 从消息菜单存一份：「我的文件」里有了，也开始算空间
  await page.goto(chat)
  await row.locator('.attachment-file').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '存到我的文件' }).click()
  await expect(page.getByText('已存到「我的文件」')).toBeVisible()
  await page.goto('/files')
  await expect(page.getByRole('row', { name: /合同\.txt/ })).toBeVisible()
  await expect(page.getByText('8 B / 5 GB')).toBeVisible()
  await context.close()
})
