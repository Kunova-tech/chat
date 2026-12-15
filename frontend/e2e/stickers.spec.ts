import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 自创贴纸：甲用一张透明背景的图做贴纸（加白边、配表情、新建包）直接发出去，乙马上看到；
// 乙点开贴纸只看到这一张，添加到自己的贴纸（复制进新建的「我的贴纸」），再从面板里发一张回去

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

/** 在页面里画一张透明背景的 PNG：中间一个橙色圆脸 */
async function makeFace(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 300
    const g = canvas.getContext('2d')!
    g.fillStyle = '#f4a261'
    g.beginPath()
    g.arc(200, 150, 120, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#264653'
    g.beginPath()
    g.arc(160, 120, 14, 0, Math.PI * 2)
    g.arc(240, 120, 14, 0, Math.PI * 2)
    g.fill()
    return canvas.toDataURL('image/png')
  })
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

test('make a sticker, send it, and the other person saves that one sticker', async ({ browser, request }) => {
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

  // 甲：贴纸面板还是空的 → 做一张
  await a.page.getByRole('button', { name: '贴纸', exact: true }).click()
  const panel = a.page.getByRole('dialog', { name: '贴纸' })
  await expect(panel).toContainText('还没有贴纸')
  await shot(a.page, 'sticker-panel-empty')
  await panel.getByRole('button', { name: '做贴纸' }).click()

  const maker = a.page.getByRole('dialog', { name: '做一张贴纸' })
  const chooser = a.page.waitForEvent('filechooser')
  await maker.getByRole('button', { name: '选择图片' }).click()
  await (await chooser).setFiles({ name: 'face.png', mimeType: 'image/png', buffer: await makeFace(a.page) })
  await maker.getByText('加白边').click()
  await maker.getByLabel('配一个表情（可以不填）').fill('😺')
  await maker.getByLabel('包的名字').fill('猫脸')
  await shot(a.page, 'sticker-maker')
  await maker.getByRole('button', { name: '存好并发送' }).click()
  await expect(maker).toBeHidden({ timeout: 15_000 })

  // 两边都看到这张贴纸，没有气泡
  const sentA = a.page.getByRole('img', { name: '贴纸 😺' })
  await expect(sentA).toBeVisible()
  await expect(a.page.locator('.msg.is-sticker')).toHaveCount(1)
  const seenB = b.page.getByRole('img', { name: '贴纸 😺' })
  await expect(seenB).toBeVisible({ timeout: 5_000 })
  await shot(a.page, 'sticker-sent-mine')
  await shot(b.page, 'sticker-seen-other')

  // 乙：点开贴纸，只看到这一张（看不到甲的包「猫脸」），添加到自己的贴纸
  await b.page.getByRole('button', { name: '贴纸 😺' }).click()
  const saveDialog = b.page.getByRole('dialog', { name: '贴纸' })
  await expect(saveDialog).not.toContainText('猫脸')
  await shot(b.page, 'sticker-save-dialog')
  await saveDialog.getByRole('button', { name: '添加到我的贴纸' }).click()
  await expect(saveDialog).toContainText('已添加到「我的贴纸」')
  await expect(saveDialog.getByRole('button', { name: '已在我的贴纸里' })).toBeDisabled()
  await saveDialog.getByRole('button', { name: '关闭' }).first().click()

  // 乙：面板里是自己的「我的贴纸」，点一下发回去
  await b.page.getByRole('button', { name: '贴纸', exact: true }).click()
  const panelB = b.page.getByRole('dialog', { name: '贴纸' })
  await expect(panelB.getByRole('tab', { name: '我的贴纸' })).toBeVisible()
  await expect(panelB.getByRole('tab', { name: '猫脸' })).toHaveCount(0)
  await panelB.getByRole('tab', { name: '我的贴纸' }).click()
  await shot(b.page, 'sticker-panel-pack')
  await panelB.getByRole('button', { name: '贴纸 😺' }).click()
  await expect(panelB).toBeHidden()
  await expect(a.page.locator('.msg.is-sticker')).toHaveCount(2, { timeout: 5_000 })
  await shot(a.page, 'sticker-conversation')

  // 甲：管理我的贴纸里看得到自己的包
  await a.page.getByRole('button', { name: '贴纸', exact: true }).click()
  await a.page.getByRole('dialog', { name: '贴纸' }).getByRole('button', { name: '管理我的贴纸' }).click()
  const manager = a.page.getByRole('dialog', { name: '我的贴纸' })
  await expect(manager).toContainText('猫脸')
  await manager.getByRole('button', { name: /猫脸/ }).click()
  await shot(a.page, 'sticker-manager')
})
