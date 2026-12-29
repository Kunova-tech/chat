import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi, openFilePicker } from './helpers'
import { xlsx } from './officeFiles'

// 在聊天里编辑文件（ADR-0039）。要有文档服务器：docker compose -f deploy/compose.dev.yml up -d office，设 E2E_OFFICE=1 才测
test.skip(!process.env.E2E_OFFICE, '没有文档服务器')

const shot = (page: Page, name: string) =>
  process.env.E2E_SHOTS ? page.screenshot({ path: `test-results/edit-files-${name}.png` }) : undefined

/** 编辑器在两层 iframe 里：我们的外框，里面才是编辑器 */
const editor = (page: Page) => page.frameLocator('.file-pane-editor iframe').frameLocator('iframe')

test('edit a spreadsheet from the chat; everyone gets the new version and an old quote keeps its own', async ({ browser, request }) => {
  test.setTimeout(150_000)
  const stamp = Date.now()
  const [nameA, nameB] = [`林嘉怡 ${stamp}`, `陈凯 ${stamp}`]
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await b.page.setViewportSize({ width: 390, height: 780 })
  await signInThroughUi(b.page, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  const chooser = a.page.waitForEvent('filechooser')
  await openFilePicker(a.page)
  await (await chooser).setFiles([{ name: '补货.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsx({ 补货明细: [['品项', 'J1'], ['鲜奶', 8], ['白糖', 5]] }) }])
  await expect(a.page.locator('.composer-file.is-done')).toHaveCount(1)
  const composer = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await composer.press('Enter')

  // 先引用 B2（第一版），再编辑
  await a.page.getByRole('button', { name: '打开 补货.xlsx' }).click()
  const pane = a.page.getByRole('region', { name: /补货\.xlsx/ })
  await pane.locator('.sheet-cell', { hasText: /^8$/ }).click()
  await pane.getByRole('button', { name: '引用 B2' }).click()
  await composer.pressSequentially('够吗')
  await composer.press('Enter')
  await pane.getByRole('button', { name: '编辑' }).click()
  const cell = editor(a.page).locator('#ce-cell-name')
  await expect(cell).toBeVisible({ timeout: 45_000 })
  await expect(pane.getByText('正在打开编辑器')).toBeHidden({ timeout: 45_000 })
  await a.page.waitForTimeout(1500)
  await cell.fill('B2')
  await cell.press('Enter')
  await a.page.keyboard.type('99', { delay: 80 })
  // 不按回车就点「完成」：正在打的那一格也要存上
  await shot(a.page, 'desktop')
  await pane.getByRole('button', { name: '完成' }).click()
  await expect(pane.getByText('正在存成新的一版')).toBeVisible()
  await expect(pane.getByText('已存成第 2 版')).toBeVisible({ timeout: 40_000 })
  await expect(pane.locator('.sheet-cell', { hasText: /^99$/ })).toBeVisible()
  await expect(a.page.locator('.attachment-file-size')).toContainText('第 2 版')
  await shot(a.page, 'saved')

  // 对方在手机上：引用打开的还是第一版，可以换到最新的
  await b.page.getByRole('link', { name: new RegExp(nameA) }).first().click()
  await b.page.getByRole('button', { name: /补货明细 · B2：8/ }).click()
  const phone = b.page.getByRole('dialog', { name: /补货\.xlsx/ })
  await expect(phone.getByText('正在看第 1 版，最新的是第 2 版。')).toBeVisible()
  await expect(phone.locator('.sheet-cell', { hasText: /^8$/ })).toBeVisible()
  await shot(b.page, 'phone-old')
  await phone.getByRole('button', { name: '看最新的' }).click()
  await expect(phone.locator('.sheet-cell', { hasText: /^99$/ })).toBeVisible()

  // 手机上也能打开编辑器；没改就关掉，不多一版
  await phone.getByRole('button', { name: '编辑' }).click()
  await expect(phone.getByText('正在打开编辑器')).toBeHidden({ timeout: 45_000 })
  await b.page.waitForTimeout(1500)
  await shot(b.page, 'phone-editor')
  await phone.getByRole('button', { name: '完成' }).click()
  await expect(phone.locator('.sheet-cell', { hasText: /^99$/ })).toBeVisible()

  // 恢复第一版
  await pane.getByRole('button', { name: '更多' }).click()
  await a.page.getByRole('menuitem', { name: '版本历史' }).click()
  const history = a.page.getByRole('dialog', { name: '版本历史' })
  await expect(history.getByText('第 1 版')).toBeVisible()
  await shot(a.page, 'history')
  await history.getByRole('button', { name: '恢复成这一版' }).click()
  await expect(pane.locator('.sheet-cell', { hasText: /^8$/ })).toBeVisible()
  await expect(a.page.locator('.attachment-file-size')).toContainText('第 3 版')
})

test('edit a file on the Files page; it becomes the next version', async ({ browser, request }) => {
  test.setTimeout(150_000)
  const user = await newEmployee(request, `何敏 ${Date.now()}`)
  const { page } = await newDevice(browser)
  await signInThroughUi(page, user.email, user.password)
  const token = (await page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
  const made = await page.request.post('/api/drive/files', { headers: { 'X-XSRF-TOKEN': token }, multipart: { file: {
    name: '补货.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsx({ 补货明细: [['品项', 'J1'], ['鲜奶', 8]] }) } } })
  expect(made.status()).toBe(201)
  const { id } = (await made.json()) as { id: string }
  await page.goto('/files')
  // 点开就是编辑器，不用先看预览再点「编辑」
  const file = page.getByRole('button', { name: /补货\.xlsx/ }).first()
  await file.click()
  const preview = page.locator('dialog.drive-preview')
  const cell = editor(page).locator('#ce-cell-name')
  await expect(cell).toBeVisible({ timeout: 45_000 })
  await expect(preview.getByText('已保存')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  await cell.fill('B2')
  await cell.press('Enter')
  await page.keyboard.type('99', { delay: 80 })
  await shot(page, 'drive-editor')
  // 改到一半点「下载」：先存成新的一版，下到的是改好的，编辑器接着开
  await preview.getByRole('button', { name: '更多操作', exact: true }).click()
  await shot(page, 'drive-menu')
  const download = page.waitForEvent('download', { timeout: 45_000 })
  await preview.getByRole('menuitem', { name: '下载' }).click()
  await expect(preview.getByText('正在存成新的一版')).toBeVisible()
  await download
  await expect(preview.getByText('已保存')).toBeVisible({ timeout: 45_000 })
  // 版本历史在旁边，编辑器不关；看旧版本盖在上面
  await preview.getByRole('button', { name: '版本历史' }).click()
  await expect(preview.getByText('第 2 版').first()).toBeVisible()
  await shot(page, 'drive-side')
  await preview.getByRole('button', { name: '查看' }).click()
  await expect(preview.getByText('正在看第 1 版')).toBeVisible()
  await preview.getByRole('button', { name: '回到最新版' }).first().click()
  // 没再改：点返回马上就关，不多出一版
  await preview.getByRole('button', { name: '返回' }).click()
  await expect(preview).toHaveCount(0)
  await expect(page.getByText('第 2 版').first()).toBeVisible()

  // 手机上也是点一下就进
  await page.setViewportSize({ width: 390, height: 780 })
  await page.reload()
  await page.getByRole('button', { name: /补货\.xlsx/ }).first().click()
  await expect(preview.getByText('已保存')).toBeVisible({ timeout: 45_000 })
  await page.waitForTimeout(1000)
  await shot(page, 'drive-phone')
  await preview.getByRole('button', { name: '返回' }).click()
  await expect(preview).toHaveCount(0)

  // 只能看的同事：同一个编辑器，写明不能改，没有「开始」这些改东西的分页
  const other = await newEmployee(request, `许琳 ${Date.now()}`)
  const shared = await page.request.put(`/api/drive/items/${id}/shares`, { headers: { 'X-XSRF-TOKEN': token },
    data: { entries: [{ type: 'user', id: other.id, role: 'viewer' }] } })
  expect(shared.ok()).toBe(true)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, other.email, other.password)
  await b.page.goto('/files/shared')
  await b.page.getByRole('button', { name: /补货\.xlsx/ }).first().click()
  await expect(b.page.locator('dialog.drive-preview').getByText('你只能看，不能改')).toBeVisible({ timeout: 45_000 })
  await expect(editor(b.page).getByText('视图', { exact: true }).first()).toBeVisible()
  await expect(editor(b.page).getByText('公式', { exact: true }).filter({ visible: true })).toHaveCount(0)
  // 真的打字也改不动
  await editor(b.page).locator('#ce-cell-name').fill('B2')
  await editor(b.page).locator('#ce-cell-name').press('Enter')
  await b.page.keyboard.type('77', { delay: 60 })
  await b.page.keyboard.press('Enter')
  await b.page.waitForTimeout(500)
  await editor(b.page).locator('#ce-cell-name').fill('B2')
  await editor(b.page).locator('#ce-cell-name').press('Enter')
  await expect(editor(b.page).locator('#ce-cell-content')).toHaveValue('99')
  await shot(b.page, 'drive-viewer')
})

/** 断网：接口、网页都连不上，编辑器和服务器的那条连线断掉（setOffline 不会断已经连着的） */
async function cuttable(page: Page) {
  await page.context().addInitScript(() => {
    const Real = window.WebSocket
    const state = { down: false, open: new Set<WebSocket>() }
    Object.assign(window, { cutSockets: (down: boolean) => {
      state.down = down
      if (down) for (const ws of state.open) ws.close()
    } })
    window.WebSocket = class extends Real {
      constructor(url: string | URL, protocols?: string | string[]) {
        // 开发服务器自己的那条不断：断了它会把整页刷新
        const dev = String(protocols).startsWith('vite')
        super(state.down && !dev ? 'ws://127.0.0.1:1' : url, protocols)
        if (dev) return
        state.open.add(this)
        this.addEventListener('close', () => state.open.delete(this))
      }
    }
  })
  return async (off: boolean) => {
    await page.context().setOffline(off)
    for (const frame of page.frames()) await frame.evaluate((down) => (window as unknown as { cutSockets?: (d: boolean) => void }).cutSockets?.(down), off)
  }
}

test('keep editing without a connection; it uploads by itself and never overwrites someone else', async ({ browser, request }) => {
  test.setTimeout(240_000)
  const user = await newEmployee(request, `何敏 ${Date.now()}`)
  const other = await newEmployee(request, `许琳 ${Date.now()}`)
  const { page } = await newDevice(browser)
  const cut = await cuttable(page)
  await signInThroughUi(page, user.email, user.password)
  const token = (await page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
  const headers = { 'X-XSRF-TOKEN': token }
  const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const made = await page.request.post('/api/drive/files', { headers, multipart: { file: { name: '补货.xlsx', mimeType,
    buffer: xlsx({ 补货明细: [['品项', 'J1'], ['鲜奶', 8]] }) } } })
  const { id } = (await made.json()) as { id: string }
  await page.request.put(`/api/drive/items/${id}/shares`, { headers, data: { entries: [{ type: 'user', id: other.id, role: 'editor' }] } })
  await page.goto('/files')
  await page.getByRole('button', { name: /补货\.xlsx/ }).first().click()
  const preview = page.locator('dialog.drive-preview')
  const at = editor(page).locator('#ce-cell-name')
  const put = async (cell: string, text: string) => {
    await at.fill(cell)
    await at.press('Enter')
    // 在名称框按了回车，焦点要一会儿才回到表格：马上打的第一个字会漏掉（联网也一样）
    await page.waitForTimeout(400)
    await page.keyboard.type(text, { delay: 60 })
    await page.keyboard.press('Enter')
  }
  // 编辑器刚重新打开时，跳格子可能还没有反应（内容在，只是没选到）：没跳到就再跳一次
  const shows = (cell: string, text: string) =>
    expect(async () => {
      await at.fill(cell)
      await at.press('Enter')
      await expect(editor(page).locator('#ce-cell-content')).toHaveValue(text, { timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
  await expect(preview.getByText('已保存')).toBeVisible({ timeout: 45_000 })
  await page.waitForTimeout(1500)
  // 点编辑器的标志不会打开别的网站
  await editor(page).locator('#header-logo').click({ force: true })
  await page.waitForTimeout(300)
  expect(page.context().pages()).toHaveLength(1)

  await put('B3', '11')
  await page.waitForTimeout(1500)
  await cut(true)
  await expect(preview.getByText('没有网络，改动存在这台设备上')).toBeVisible({ timeout: 30_000 })
  await put('B4', '22')
  await put('B5', '33')
  await page.waitForTimeout(2500)
  await shot(page, 'offline')
  await cut(false)
  await expect(preview.getByText('网络恢复了').first()).toBeVisible({ timeout: 20_000 })
  await shot(page, 'offline-back')
  // 断网前后改的都在，编辑器重新打开，接着能改
  await expect(preview.getByText('已保存')).toBeVisible({ timeout: 90_000 })
  await page.waitForTimeout(1500)
  for (const [cell, text] of [['B2', '8'], ['B3', '11'], ['B4', '22'], ['B5', '33']]) await shows(cell, text)

  // 断网时关掉文件、关掉网页：下次打开自己传上去。断网时别人存过新的一版：不盖，另存一份
  await cut(true)
  await expect(preview.getByText('没有网络，改动存在这台设备上')).toBeVisible({ timeout: 30_000 })
  await put('B6', '44')
  await preview.getByRole('button', { name: '返回' }).click()
  await expect(preview).toHaveCount(0)
  const mine = page.context()
  await page.close()
  const b = await newDevice(browser)
  await signInThroughUi(b.page, other.email, other.password)
  const theirs = (await b.page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
  const uploaded = await b.page.request.post(`/api/drive/items/${id}/versions`, { headers: { 'X-XSRF-TOKEN': theirs },
    multipart: { file: { name: '补货.xlsx', mimeType, buffer: xlsx({ 补货明细: [['别人改的', 1]] }) } } })
  expect(uploaded.ok()).toBe(true)
  const again = await mine.newPage()
  await mine.setOffline(false)
  await again.goto('/files')
  await expect(again.getByText(/另存成了「补货（何敏.*断网时改的）\.xlsx」/)).toBeVisible({ timeout: 60_000 })
  await shot(again, 'offline-copied')
  await again.reload()
  await expect(again.getByRole('button', { name: /断网时改的/ }).first()).toBeVisible()
})

// 真的打印会弹系统的窗口，这里只记下「要打印了」和要打的几页（printPdf.ts 画的那种；浏览器自带的 PDF 打印要有窗口才有）
for (const phone of [false, true]) {
  test(`print from the editor${phone ? ' on a phone' : ''}: pages go to the print window, nothing is downloaded`, async ({ browser, request }) => {
    test.setTimeout(90_000)
    const user = await newEmployee(request, `印刷 ${Date.now()}`)
    const context = await browser.newContext(phone ? { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true } : {})
    const page = await context.newPage()
    let downloads = 0
    page.on('download', () => downloads++)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'pdfViewerEnabled', { get: () => false })
      const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get() {
        const w = real.get!.call(this) as Window
        if (this.className === 'print-frame') w.print = () => Object.assign(window, { printed: w.document.images.length })
        return w
      } })
    })
    await signInThroughUi(page, user.email, user.password)
    const token = (await context.cookies()).find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
    await page.request.post('/api/drive/files', { headers: { 'X-XSRF-TOKEN': token }, multipart: { file: { name: '补货.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx({ 补货明细: [['品项', 'J1'], ['鲜奶', 8]] }) } } })
    await page.goto('/files')
    await page.getByRole('button', { name: /补货\.xlsx/ }).first().click()
    await expect(page.locator('dialog.drive-preview').getByText('已保存')).toBeVisible({ timeout: 45_000 })
    await page.waitForTimeout(1500)
    if (phone) {
      await page.getByRole('button', { name: '更多操作', exact: true }).tap()
      await page.getByRole('button', { name: '打印' }).tap()
    } else {
      await editor(page).locator('#slot-btn-print, #slot-btn-dt-print').locator('button').first().click()
      await editor(page).getByRole('button', { name: /^(保存并)?打印$/ }).last().click()
    }
    await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed), { timeout: 20_000 }).toBe(1)
    expect(downloads).toBe(0)
  })
}

test('on a phone: the bar at the bottom edits, undo is in the header, and the change becomes a new version', async ({ browser, request }) => {
  test.setTimeout(100_000)
  const user = await newEmployee(request, `掌上 ${Date.now()}`)
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36' })
  const page = await context.newPage()
  await signInThroughUi(page, user.email, user.password)
  const token = (await context.cookies()).find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
  await page.request.post('/api/drive/files', { headers: { 'X-XSRF-TOKEN': token }, multipart: { file: { name: '补货.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx({ 补货明细: [['品项', 'J1'], ['鲜奶', 8]] }) } } })
  await page.goto('/files')
  await page.getByRole('button', { name: /补货\.xlsx/ }).first().click()
  const preview = page.locator('dialog.drive-preview')
  const frame = page.frameLocator('.file-pane-editor iframe')
  await expect(preview.getByText('已保存')).toBeVisible({ timeout: 45_000 })
  // 编辑器自己那排工具栏不出现，下面是带字的一排
  await expect(editor(page).locator('#editor-navbar')).toBeHidden()
  const undo = preview.getByRole('button', { name: '撤销' })
  await expect(undo).toBeDisabled()
  await frame.getByRole('button', { name: '改内容' }).tap()
  await page.waitForTimeout(400)
  await page.keyboard.type('9', { delay: 60 })
  await frame.getByRole('button', { name: '收起' }).tap()
  await expect(undo).toBeEnabled()
  await undo.tap()
  await expect(undo).toBeDisabled()
  await frame.getByRole('button', { name: '改内容' }).tap()
  await page.waitForTimeout(400)
  await page.keyboard.type('7', { delay: 60 })
  await frame.getByRole('button', { name: '收起' }).tap()
  // 面板从下面升起，「完成」收起来
  await frame.getByRole('button', { name: '格式' }).tap()
  await expect(editor(page).getByText('文字颜色').filter({ visible: true }).first()).toBeVisible()
  // 编辑器自己叠着两份「完成」，按位置点，和手指一样
  await page.waitForTimeout(500)
  const done = (await editor(page).locator('.sheet-modal.modal-in .sheet-close').filter({ visible: true }).first().boundingBox())!
  await page.touchscreen.tap(done.x + done.width / 2, done.y + done.height / 2)
  await expect(editor(page).locator('.sheet-modal.modal-in')).toHaveCount(0)
  await frame.getByRole('button', { name: '插入' }).tap()
  await expect(frame.getByRole('button', { name: '图表' })).toBeVisible()
  await frame.getByRole('button', { name: '完成' }).tap()
  await shot(page, 'phone-bar')
  await preview.getByRole('button', { name: '返回' }).tap()
  await expect(preview).toHaveCount(0, { timeout: 15_000 })
  await page.waitForTimeout(12_000)
  await page.reload()
  await page.getByRole('button', { name: /补货\.xlsx/ }).first().click()
  await preview.getByRole('button', { name: '更多操作', exact: true }).tap()
  await expect(page.locator('.sheet').getByText('第 2 版')).toBeVisible({ timeout: 20_000 })
})
