import { expect, test, type Page } from '@playwright/test'
import { devAdmin, newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 贴纸：
// 1. 甲点「＋」一次选两张图加进收藏，点一张发出去；乙点开只看到这一张，加到自己的收藏，再发回去
// 2. 管理员让甲当贴纸编辑；甲建公司贴纸包、传图、发布，只给乙用：乙的面板里自动有，丙没有

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

/** 在页面里画一张透明背景的 PNG：一个圆脸，颜色不同就是不同的图 */
async function makeFace(page: Page, color: string) {
  const dataUrl = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 300
    const g = canvas.getContext('2d')!
    g.fillStyle = fill
    g.beginPath()
    g.arc(200, 150, 120, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#264653'
    g.beginPath()
    g.arc(160, 120, 14, 0, Math.PI * 2)
    g.arc(240, 120, 14, 0, Math.PI * 2)
    g.fill()
    return canvas.toDataURL('image/png')
  }, color)
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

const openPanel = async (page: Page) => {
  await page.locator('.composer-sticker').click()
  return page.getByRole('dialog', { name: '贴纸' })
}

test('add stickers with ＋, send one, and the other person adds just that one', async ({ browser, request }) => {
  const userA = await newEmployee(request, '林雨')
  const userB = await newEmployee(request, '李明')
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)

  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  const chat = a.page.url()
  const composerA = a.page.getByRole('combobox', { name: /^发消息给/ })
  await composerA.fill('先打个招呼')
  await composerA.press('Enter')
  await b.page.goto(chat)

  // 甲：收藏还是空的 → 点「＋」一次选两张
  const panel = await openPanel(a.page)
  await panel.getByRole('tab', { name: '收藏' }).click()
  await expect(panel).toContainText('点「＋」选图片加贴纸')
  const chooser = a.page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: '加贴纸' }).click()
  await (await chooser).setFiles([
    { name: 'orange.png', mimeType: 'image/png', buffer: await makeFace(a.page, '#f4a261') },
    { name: 'green.png', mimeType: 'image/png', buffer: await makeFace(a.page, '#2a9d8f') },
  ])
  const cells = panel.getByRole('button', { name: '贴纸', exact: true })
  await expect(cells).toHaveCount(2, { timeout: 15_000 })
  await shot(a.page, 'sticker-favorites')
  await cells.first().click()
  // 发了面板不关，可以接着发（像微信、Telegram）；按 Esc 关
  await expect(a.page.locator('.msg.is-sticker')).toHaveCount(1)
  await expect(panel).toBeVisible()
  await a.page.keyboard.press('Escape')
  await expect(panel).toBeHidden()

  // 两边都看到这张贴纸，没有气泡
  await expect(a.page.locator('.msg.is-sticker')).toHaveCount(1)
  await expect(b.page.locator('.msg.is-sticker')).toHaveCount(1, { timeout: 5_000 })

  // 乙：点开只看到这一张，加到自己的收藏
  await b.page.locator('.msg.is-sticker').getByRole('button', { name: '贴纸', exact: true }).click()
  const saveDialog = b.page.getByRole('dialog', { name: '贴纸' })
  await expect(saveDialog.getByRole('img')).toHaveCount(1)
  await saveDialog.getByRole('button', { name: '添加到收藏' }).click()
  await expect(saveDialog).toContainText('已添加到贴纸的「收藏」')
  await expect(saveDialog.getByRole('button', { name: '已在收藏里' })).toBeDisabled()
  await shot(b.page, 'sticker-save-dialog')
  await saveDialog.getByRole('button', { name: '关闭' }).first().click()

  // 乙：收藏里只有这一张，点一下发回去
  const panelB = await openPanel(b.page)
  await panelB.getByRole('tab', { name: '收藏' }).click()
  await expect(panelB.getByRole('button', { name: '贴纸', exact: true })).toHaveCount(1)
  await panelB.getByRole('button', { name: '贴纸', exact: true }).click()
  await expect(a.page.locator('.msg.is-sticker')).toHaveCount(2, { timeout: 5_000 })

  // 甲：整理，删掉一张
  const again = await openPanel(a.page)
  await again.getByRole('tab', { name: '收藏' }).click()
  // 整理收在 ⋯ 里
  await again.getByRole('button', { name: '整理和管理这个包' }).click()
  await again.getByRole('button', { name: '整理', exact: true }).click()
  await again.getByRole('button', { name: '贴纸', exact: true }).last().click()
  await again.getByRole('button', { name: '删除' }).click()
  await expect(again.getByRole('button', { name: '贴纸', exact: true })).toHaveCount(1)
})

test('a sticker editor publishes a company pack just for chosen people', async ({ browser, request }) => {
  const editor = await newEmployee(request, '设计师')
  const tag = String(Date.now()).slice(-6)
  const chosen = await newEmployee(request, `用得上 ${tag}`)
  const other = await newEmployee(request, '用不上')
  const admin = await devAdmin()
  await admin.put(`/api/stickers/editors/${editor.id}`)
  const name = `e2e 公司表情 ${Date.now()}`
  let packId: string | undefined
  try {
    const e = await newDevice(browser)
    await signInThroughUi(e.page, editor.email, editor.password)
    await startChatThroughUi(e.page, [chosen.email])

    // 建包（草稿）、传一张、只给「用得上」、发布
    const panel = await openPanel(e.page)
    await panel.getByRole('button', { name: '新建公司贴纸包' }).click()
    const create = e.page.getByRole('dialog', { name: '新建公司贴纸包' })
    await create.getByLabel('包的名字').fill(name)
    await create.getByRole('button', { name: '建好' }).click()
    await expect(panel.getByRole('tab', { name: `${name}（草稿）` })).toHaveAttribute('aria-selected', 'true')
    const chooser = e.page.waitForEvent('filechooser')
    await panel.getByRole('button', { name: '加贴纸' }).click()
    await (await chooser).setFiles({ name: 'pack.png', mimeType: 'image/png', buffer: await makeFace(e.page, '#e76f51') })
    await expect(panel.getByRole('button', { name: '贴纸', exact: true })).toHaveCount(1, { timeout: 15_000 })

    // 谁能用、发布都收在包名右边的 ⋯ 里
    await panel.getByRole('button', { name: '整理和管理这个包' }).click()
    await panel.getByRole('button', { name: '谁能用：全公司' }).click()
    const audience = e.page.getByRole('dialog', { name: `谁能用「${name}」` })
    await audience.getByLabel('只给选的人、部门、团队').check()
    await audience.getByLabel('按名字找').fill(tag)
    await audience.getByLabel(`用得上 ${tag}`).check()
    await shot(e.page, 'sticker-audience')
    await audience.getByRole('button', { name: '保存' }).click()
    await expect(audience).toBeHidden()
    await panel.getByRole('button', { name: '发布' }).click()
    await expect(panel.getByRole('tab', { name, exact: true })).toBeVisible()
    await expect(panel).toContainText('部分人可用')
    await shot(e.page, 'sticker-company-pack')

    // 选上的人面板里自动有，可以发；没选上的没有
    const c = await newDevice(browser)
    await signInThroughUi(c.page, chosen.email, chosen.password)
    await c.page.goto(e.page.url())
    const panelC = await openPanel(c.page)
    await panelC.getByRole('tab', { name, exact: true }).click()
    await panelC.getByRole('button', { name: '贴纸', exact: true }).click()
    await expect(e.page.locator('.msg.is-sticker')).toHaveCount(1, { timeout: 5_000 })

    const o = await newDevice(browser)
    await signInThroughUi(o.page, other.email, other.password)
    await startChatThroughUi(o.page, [editor.email])
    const panelO = await openPanel(o.page)
    await expect(panelO.getByRole('tab', { name: '收藏' })).toBeVisible()
    await expect(panelO.getByRole('tab', { name, exact: true })).toHaveCount(0)

    const mine = await admin.get<{ company: { id: string; name: string }[] }>('/api/stickers')
    packId = mine.company.find((p) => p.name === name)?.id
  } finally {
    // 不在 kunzz 里留下 e2e 的公司贴纸包和贴纸编辑
    if (packId) await admin.del(`/api/stickers/packs/${packId}`).catch(() => {})
    await admin.del(`/api/stickers/editors/${editor.id}`).catch(() => {})
    await admin.dispose()
  }
})
