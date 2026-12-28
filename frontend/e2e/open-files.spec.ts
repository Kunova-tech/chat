import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'
import { docx, pdf, xlsx } from './officeFiles'

// 在聊天里打开文件、引用到聊天（ADR-0038）。Word 要有 docs 容器才能转：设 E2E_DOCS=1 才测
const shot = (page: Page, name: string) =>
  process.env.E2E_SHOTS ? page.screenshot({ path: `test-results/open-files-${name}.png` }) : undefined

test('open a spreadsheet and a PDF beside the chat, quote a cell, and jump back to it', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `林嘉怡 ${stamp}`
  const nameB = `陈凯 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await b.page.setViewportSize({ width: 390, height: 780 })
  await signInThroughUi(b.page, userB.email, userB.password)
  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  const files = [
    { name: '门店补货清单.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx({
      补货明细: [['品项', 'J1', 'J2'], ['鲜奶', 8, 6], ...Array.from({ length: 300 }, (_, i) => [`品项 ${i + 3}`, i, i * 2])],
      配送安排: [['门店', '到货时间'], ['J1', '07:30']],
    }) },
    { name: '送货单.pdf', mimeType: 'application/pdf', buffer: pdf(['Page one', 'Page two', 'Page three']) },
    ...(process.env.E2E_DOCS ? [{ name: '收货指引.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx(['第一页的内容', '第二页的内容']) }] : []),
  ]
  const chooser = a.page.waitForEvent('filechooser')
  await a.page.getByRole('button', { name: '添加文件' }).click()
  await (await chooser).setFiles(files)
  await expect(a.page.locator('.composer-file.is-done')).toHaveCount(files.length)
  await a.page.getByRole('combobox', { name: `发消息给 ${nameB}` }).press('Enter')

  // 点卡片在右边打开，会话列表收起来
  await expect(a.page.locator('.sidebar')).toBeVisible()
  await a.page.getByRole('button', { name: '打开 门店补货清单.xlsx' }).click()
  const pane = a.page.getByRole('region', { name: /门店补货清单\.xlsx/ })
  await expect(pane.locator('.sheet-cell', { hasText: '鲜奶' })).toBeVisible()
  await expect(a.page.locator('.sidebar')).toBeHidden()
  await expect(a.page.locator('.attachment-file.is-open')).toHaveCount(1)
  await shot(a.page, 'sheet')

  // 点 B2，引用，写句话发出去
  await pane.locator('.sheet-cell', { hasText: /^8$/ }).first().click()
  await pane.getByRole('button', { name: '引用 B2' }).click()
  const composer = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await expect(a.page.locator('.reply-bar')).toContainText('补货明细 · B2：8')
  await expect(composer).toBeFocused()
  await composer.pressSequentially('J1 的鲜奶够吗？')
  await shot(a.page, 'draft')
  await composer.press('Enter')
  await expect(a.page.locator('.reply-bar')).toHaveCount(0)
  const mine = a.page.locator('.msg .file-quote')
  await expect(mine).toContainText('补货明细 · B2：8')

  // 换到别的表、别的格，再点引用：回到 B2
  await pane.getByRole('button', { name: '配送安排' }).click()
  await expect(pane.locator('.sheet-cell', { hasText: '07:30' })).toBeVisible()
  await mine.click()
  await expect(pane.locator('.file-pane-cell')).toHaveText('B28')
  await expect(pane.getByRole('button', { name: '补货明细' })).toHaveAttribute('aria-pressed', 'true')

  await expect(pane.locator('.sheet-cell', { hasText: 'J1' })).toBeInViewport()
  // 滚到很下面也画得出来
  await pane.locator('.sheet-scroll').evaluate((el) => (el.scrollTop = 200 * 26))
  await expect(pane.locator('.sheet-cell', { hasText: '品项 205' })).toBeVisible()

  // PDF：翻到第 2 页引用；放大占满，Esc 缩回，再 Esc 关掉，列表回来
  await a.page.getByRole('button', { name: '打开 送货单.pdf' }).click()
  const paper = a.page.getByRole('region', { name: /送货单\.pdf/ })
  await expect(paper).toContainText('第 1 / 3 页')
  await paper.locator('[data-page="2"]').scrollIntoViewIfNeeded()
  await paper.locator('[data-page="2"]').click()
  await expect(paper).toContainText('第 2 / 3 页')
  await shot(a.page, 'pdf')
  await paper.getByRole('button', { name: '展开' }).click()
  await expect(paper.getByRole('button', { name: '回到边看边聊' })).toBeVisible()
  await shot(a.page, 'wide')
  await paper.getByRole('button', { name: '引用这一页' }).click()
  await composer.pressSequentially('按这一页核对')
  await composer.press('Enter')
  await expect(a.page.locator('.msg .file-quote', { hasText: '第 2 页' })).toBeVisible()
  if (process.env.E2E_DOCS) {
    await a.page.getByRole('button', { name: '打开 收货指引.docx' }).click()
    const doc = a.page.getByRole('region', { name: /收货指引\.docx/ })
    await expect(doc).toContainText('第 1 / 2 页', { timeout: 60_000 })
    await shot(a.page, 'word')
    await doc.getByRole('button', { name: '关闭' }).click()
  } else {
    await paper.getByRole('button', { name: '关闭' }).click()
  }
  await expect(a.page.locator('.file-pane')).toHaveCount(0)
  await expect(a.page.locator('.sidebar')).toBeVisible()

  // 手机：点引用整屏打开到第 2 页；没发的字还在
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  const reply = b.page.getByRole('combobox', { name: /发消息/ })
  await reply.fill('写了一半')
  await shot(b.page, 'phone-chat')
  await b.page.locator('.msg .file-quote', { hasText: '第 2 页' }).click()
  const full = b.page.getByRole('dialog', { name: /送货单\.pdf/ })
  await expect(full).toContainText('第 2 / 3 页')
  // 第 2 页的顶上就在头部下面，不是只写着第 2 页
  await expect.poll(async () => (await full.locator('[data-page="2"]').boundingBox())!.y).toBeLessThan(90)
  await expect.poll(async () => (await full.locator('[data-page="2"]').boundingBox())!.y).toBeGreaterThan(40)
  await shot(b.page, 'phone-pdf')
  await full.getByRole('button', { name: '返回' }).click()
  await expect(full).toHaveCount(0)
  await expect(reply).toHaveValue('写了一半')
  await b.page.locator('.msg .file-quote', { hasText: 'B2' }).click()
  const table = b.page.getByRole('dialog', { name: /门店补货清单\.xlsx/ })
  await expect(table.locator('.file-pane-cell')).toHaveText('B28')
  await shot(b.page, 'phone-sheet')
  await table.getByRole('button', { name: '引用 B2' }).click()
  await expect(table).toHaveCount(0)
  await expect(b.page.locator('.reply-bar')).toContainText('B2：8')
  await expect(reply).toHaveValue('写了一半')

  await a.context.close()
  await b.context.close()
})
