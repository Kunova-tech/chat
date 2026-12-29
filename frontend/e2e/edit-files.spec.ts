import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'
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
  await a.page.getByRole('button', { name: '添加文件' }).click()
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
  await page.goto('/files')
  await page.getByRole('button', { name: /补货\.xlsx/ }).first().click()
  const preview = page.locator('dialog.drive-preview')
  await shot(page, 'drive-preview')
  await preview.getByRole('button', { name: '编辑', exact: true }).click()
  const cell = editor(page).locator('#ce-cell-name')
  await expect(cell).toBeVisible({ timeout: 45_000 })
  await page.waitForTimeout(3000)
  await cell.fill('B2')
  await cell.press('Enter')
  await page.keyboard.type('99', { delay: 80 })
  await shot(page, 'drive-editor')
  await preview.getByRole('button', { name: '完成' }).click()
  await expect(preview.getByText('正在存成新的一版')).toBeVisible()
  await expect(preview.getByText('已存成第 2 版')).toBeVisible({ timeout: 40_000 })
  await shot(page, 'drive-saved')
  await preview.getByRole('button', { name: '关闭' }).click()
  await expect(page.getByText('第 2 版').first()).toBeVisible()
})
