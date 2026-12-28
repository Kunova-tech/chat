import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 从聊天的「文件」里删除：甲发一张图加一份文档（同一条消息），再发一份文档。
// 乙删掉第一条（只是乙没了，甲还在）；甲为所有人撤回第二条，乙开着的「文件」里跟着消失。

test.use({ viewport: { width: 1280, height: 800 } })

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const doc = (name: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

async function pick(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '添加文件' }).click()
  await (await chooser).setFiles(files)
}

test('delete files, pictures from the Files tab: only for me, or recalled for everyone', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const a = (await newDevice(browser)).page
  const b = (await newDevice(browser)).page
  await signInThroughUi(a, userA.email, userA.password)
  await signInThroughUi(b, userB.email, userB.password)
  await startChatThroughUi(a, [userB.email])
  await expect(a.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()

  await pick(a, [{ name: 'pixel.png', mimeType: 'image/png', buffer: PIXEL }, doc('计划.txt')])
  const caption = a.getByRole('textbox', { name: '添加说明…' })
  await caption.click()
  await caption.pressSequentially('都在这里')
  await caption.press('Enter')
  await expect(a.locator('.msg-scroll .msg', { hasText: '都在这里' }).locator('.attachment-file')).toBeVisible()
  await pick(a, [doc('报价.txt')])
  await expect(a.locator('.composer-file.is-done')).toHaveCount(1)
  await a.getByRole('button', { name: '发送', exact: true }).click()
  await expect(a.locator('.msg-scroll .attachment-file', { hasText: '报价.txt' })).toBeVisible()

  const openFiles = async (page: Page) => {
    await page.getByRole('tablist', { name: '会话内容' }).getByRole('tab', { name: /文件/ }).click()
    return page.getByRole('tablist', { name: '文件分类' })
  }
  await b.locator('.convo-item', { hasText: nameA }).click()
  const kindsB = await openFiles(b)
  const tile = b.getByRole('button', { name: '查看大图：pixel.png' })
  await tile.hover()
  await expect(b.getByRole('button', { name: '删除 pixel.png' })).toHaveCSS('opacity', '1')
  await shot(b, '1-media-hover')
  await kindsB.getByRole('tab', { name: /文件/ }).click()
  await expect(b.getByRole('button', { name: '删除 报价.txt' })).toBeVisible()
  await shot(b, '2-files')

  // 乙删甲的：只能从自己这里删，说清楚同一条里还有什么
  await b.getByRole('button', { name: '删除 计划.txt' }).click()
  const boxB = b.getByRole('dialog', { name: '删除这条消息？' })
  await expect(boxB).toContainText('这条消息里一共有 2 个文件，会一起删除。')
  await expect(boxB.getByRole('button', { name: '为所有人撤回' })).toHaveCount(0)
  await shot(b, '3-dialog')
  await boxB.getByRole('button', { name: '删除' }).click()
  await expect(b.locator('.shared-file')).toHaveCount(1)
  await kindsB.getByRole('tab', { name: /媒体/ }).click()
  await expect(b.getByText('还没有发过图片和视频')).toBeVisible()
  await kindsB.getByRole('tab', { name: /文件/ }).click()

  // 甲那边两份都还在；甲为所有人撤回第二份，乙开着的「文件」里也没了
  const kindsA = await openFiles(a)
  await expect(a.getByRole('button', { name: '查看大图：pixel.png' })).toBeVisible()
  await kindsA.getByRole('tab', { name: /文件/ }).click()
  await expect(a.locator('.shared-file')).toHaveCount(2)
  await a.getByRole('button', { name: '删除 报价.txt' }).click()
  await a.getByRole('dialog', { name: '删除这条消息？' }).getByRole('button', { name: '为所有人撤回' }).click()
  await expect(a.locator('.shared-file')).toHaveCount(1)
  await expect(b.locator('.shared-file')).toHaveCount(0)

  // 手机宽度：文件那一行也有删除；图片点开大图删
  await a.setViewportSize({ width: 390, height: 844 })
  await a.goto(a.url().replace(/\?.*/, '?tab=files'))
  await expect(a.getByRole('button', { name: '查看大图：pixel.png' })).toBeVisible()
  await a.getByRole('tab', { name: '文件', exact: false }).last().click()
  await expect(a.getByRole('button', { name: '删除 计划.txt' })).toBeVisible()
  await shot(a, '4-phone-files')
})
