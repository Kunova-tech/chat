import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, openFilePicker, signInThroughUi, startChatThroughUi } from './helpers'
import { xlsx } from './officeFiles'

// 文件开在自己的标签页里（ADR-0043）：原来的页面不动，能同时开几个。要有文档服务器，设 E2E_OFFICE=1 才测
test.skip(!process.env.E2E_OFFICE, '没有文档服务器')

const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const shot = (page: Page, name: string) =>
  process.env.E2E_SHOTS ? page.screenshot({ path: `test-results/open-apart-${name}.png` }) : undefined
const editor = (page: Page) => page.frameLocator('.file-pane-editor iframe').frameLocator('iframe')
const opened = async (from: Page, click: () => Promise<void>) => {
  const [page] = await Promise.all([from.context().waitForEvent('page'), click()])
  return page
}

test('two spreadsheets open in their own tabs while the files list stays; closing a tab keeps the last typed cell', async ({ browser, request }) => {
  test.setTimeout(150_000)
  const user = await newEmployee(request, `核对 ${Date.now()}`)
  const { page } = await newDevice(browser)
  await signInThroughUi(page, user.email, user.password)
  const token = (await page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
  for (const name of ['管理费.xlsx', '发票.xlsx']) {
    const made = await page.request.post('/api/drive/files', { headers: { 'X-XSRF-TOKEN': token },
      multipart: { file: { name, mimeType, buffer: xlsx({ 明细: [['品项', 'J1'], [name, 8]] }) } } })
    expect(made.status()).toBe(201)
  }
  await page.goto('/files')
  const link = (name: string) => page.getByRole('link', { name: new RegExp(name) }).first()
  const fees = await opened(page, () => link('管理费').click())
  const invoice = await opened(page, () => link('发票').click())
  await expect(page).toHaveURL(/\/files\/drive$/)
  await expect(page.locator('dialog.drive-preview')).toHaveCount(0)
  for (const [tab, name] of [[fees, '管理费.xlsx'], [invoice, '发票.xlsx']] as const) {
    await expect(tab).toHaveTitle(name)
    await expect(tab.getByText('已保存')).toBeVisible({ timeout: 60_000 })
  }
  await shot(fees, 'fees')

  // 打了字没按回车，直接关标签页：这一格也要存上
  await fees.bringToFront()
  await fees.waitForTimeout(1500)
  const cell = editor(fees).locator('#ce-cell-name')
  await cell.fill('B2')
  await cell.press('Enter')
  await fees.waitForTimeout(400)
  await fees.keyboard.type('99', { delay: 80 })
  // 浏览器先问一句要不要离开；留下来那一刻已经送出去了，再关就不问
  const asked = fees.waitForEvent('dialog')
  await fees.close({ runBeforeUnload: true })
  const ask = await asked
  expect(ask.type()).toBe('beforeunload')
  await ask.dismiss()
  await fees.waitForTimeout(2_500)
  await Promise.all([fees.waitForEvent('close'), fees.close({ runBeforeUnload: true })])
  await page.bringToFront()
  await expect(page.locator('tr', { hasText: '管理费.xlsx' }).getByText('第 2 版')).toBeVisible({ timeout: 45_000 })
  const again = await opened(page, () => link('管理费').click())
  await expect(again.getByText('已保存')).toBeVisible({ timeout: 60_000 })
  await again.waitForTimeout(1500)
  await expect(async () => {
    await editor(again).locator('#ce-cell-name').fill('B2')
    await editor(again).locator('#ce-cell-name').press('Enter')
    await expect(editor(again).locator('#ce-cell-content')).toHaveValue('99', { timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  // 没改过：点关闭马上就关
  await Promise.all([again.waitForEvent('close'), again.getByRole('button', { name: '关闭' }).click()])
  expect(invoice.isClosed()).toBe(false)
})

test('a file in a chat moves to its own tab at the same cell and the chat is free again', async ({ browser, request }) => {
  test.setTimeout(100_000)
  const stamp = Date.now()
  const user = await newEmployee(request, `林嘉怡 ${stamp}`)
  const other = await newEmployee(request, `陈凯 ${stamp}`)
  const { page } = await newDevice(browser)
  await signInThroughUi(page, user.email, user.password)
  await startChatThroughUi(page, [other.email])
  const chooser = page.waitForEvent('filechooser')
  await openFilePicker(page)
  await (await chooser).setFiles([{ name: '补货.xlsx', mimeType, buffer: xlsx({ 补货明细: [['品项', 'J1'], ['鲜奶', 8]] }) }])
  await expect(page.locator('.composer-file.is-done')).toHaveCount(1)
  const composer = page.getByRole('combobox', { name: `发消息给 陈凯 ${stamp}` })
  await composer.press('Enter')
  await page.getByRole('button', { name: '打开 补货.xlsx' }).click()
  const pane = page.getByRole('region', { name: /补货\.xlsx/ })
  await expect(pane.locator('.sheet-cell', { hasText: /^8$/ })).toBeVisible()
  await shot(page, 'chat-pane')
  const tab = await opened(page, () => pane.getByRole('link', { name: '在新标签页打开' }).click())
  await expect(pane).toHaveCount(0)
  await composer.fill('在核对了')
  await composer.press('Enter')
  await expect(page.getByText('在核对了').first()).toBeVisible()
  await expect(tab).toHaveTitle('补货.xlsx')
  await expect(tab.locator('.sheet-cell', { hasText: /^8$/ })).toBeVisible()
  await shot(tab, 'chat-tab')
  await tab.getByRole('button', { name: '编辑' }).click()
  await expect(tab.getByText('正在打开编辑器')).toBeHidden({ timeout: 60_000 })
  await tab.getByRole('button', { name: '完成' }).click()
  await expect(tab.locator('.sheet-cell', { hasText: /^8$/ })).toBeVisible()
  await Promise.all([tab.waitForEvent('close'), tab.getByRole('button', { name: '关闭' }).click()])
})
