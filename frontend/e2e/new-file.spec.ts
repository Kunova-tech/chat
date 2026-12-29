import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 从聊天里、「文件」页里新建空白文件（ADR-0041）。要有文档服务器，设 E2E_OFFICE=1 才测
test.skip(!process.env.E2E_OFFICE, '没有文档服务器')

const shot = (page: Page, name: string) =>
  process.env.E2E_SHOTS ? page.screenshot({ path: `test-results/new-file-${name}.png` }) : undefined
const editor = (page: Page) => page.frameLocator('.file-pane-editor iframe').frameLocator('iframe')

test('create a spreadsheet from the chat: it is sent at once, opens in the editor, and the other person sees what was typed', async ({ browser, request }) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const [nameA, nameB] = [`新建甲 ${stamp}`, `新建乙 ${stamp}`]
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  await startChatThroughUi(a.page, [userB.email])
  // 打了一半的字不跟着发出去
  const composer = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await composer.pressSequentially('还没写完')
  const attach = a.page.getByRole('button', { name: '添加文件' })
  // 问到了有在线编辑器才出菜单
  await expect(attach).toHaveAttribute('aria-haspopup', 'menu')
  await attach.click()
  await shot(a.page, 'menu')
  await a.page.getByRole('menuitem', { name: '新建表格' }).click()
  const name = a.page.getByRole('textbox', { name: '文件名' })
  await expect(name).toHaveValue(/^表格 \d+月\d+日$/)
  await shot(a.page, 'name')
  await name.fill('补货 12/29')
  await name.press('Enter')

  const pane = a.page.getByRole('region', { name: /补货 12-29\.xlsx/ })
  await expect(pane.getByRole('button', { name: '完成' })).toBeVisible({ timeout: 15_000 })
  await expect(a.page.getByRole('button', { name: '打开 补货 12-29.xlsx' })).toBeVisible()
  await expect(composer).toContainText('还没写完')
  const cell = editor(a.page).locator('#ce-cell-name')
  await expect(cell).toBeVisible({ timeout: 45_000 })
  await expect(pane.getByText('正在打开编辑器')).toBeHidden({ timeout: 45_000 })
  await a.page.waitForTimeout(1500)
  await cell.fill('A1')
  await cell.press('Enter')
  await a.page.waitForTimeout(400)
  await a.page.keyboard.type('88', { delay: 80 })
  await shot(a.page, 'editor')
  await pane.getByRole('button', { name: '完成' }).click()
  await expect(pane.getByText('已存成第 2 版')).toBeVisible({ timeout: 40_000 })

  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await b.page.getByRole('link', { name: new RegExp(nameA) }).first().click()
  await b.page.getByRole('button', { name: '打开 补货 12-29.xlsx' }).click()
  await expect(b.page.locator('.sheet-cell', { hasText: /^88$/ })).toBeVisible({ timeout: 20_000 })
})

test('on a phone the plus sheet creates a document; the Files page creates one in the open folder', async ({ browser, request }) => {
  test.setTimeout(120_000)
  const user = await newEmployee(request, `新建丙 ${Date.now()}`)
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const page = await context.newPage()
  await signInThroughUi(page, user.email, user.password)
  const token = (await context.cookies()).find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
  const notes = await (await page.request.post('/api/chats/self', { headers: { 'X-XSRF-TOKEN': token } })).json()
  await page.goto(`/chat/c/${notes.id}`)
  await page.getByRole('button', { name: '添加文件' }).tap()
  await page.waitForTimeout(500)
  await shot(page, 'phone-plus')
  await page.getByRole('button', { name: '文档', exact: true }).tap()
  await expect(page.getByText('会放进「我的笔记」')).toBeVisible()
  await page.waitForTimeout(400)
  await shot(page, 'phone-name')
  await page.getByRole('button', { name: '新建', exact: true }).tap()
  await expect(page.frameLocator('.file-pane-editor iframe').getByRole('button', { name: '收起' })).toBeVisible({ timeout: 45_000 })
  await shot(page, 'phone-editor')

  // 「文件」页：放进现在的文件夹，不发到聊天
  await page.goto('/files/drive')
  await page.getByRole('button', { name: '新建或上传' }).tap()
  await page.waitForTimeout(300)
  await shot(page, 'phone-files')
  await page.getByRole('menuitem', { name: '新建演示' }).tap()
  await page.getByRole('textbox', { name: '文件名' }).fill('晨会')
  await page.getByRole('button', { name: '新建', exact: true }).tap()
  const preview = page.locator('dialog.drive-preview')
  await expect(preview.getByText('已保存')).toBeVisible({ timeout: 45_000 })
  await page.waitForTimeout(800)
  await shot(page, 'phone-slides')
  await preview.getByRole('button', { name: '返回' }).tap()
  await expect(preview).toHaveCount(0)
  await expect(page.getByRole('button', { name: /晨会\.pptx/ }).first()).toBeVisible()
})
