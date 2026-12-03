import { expect, test, type Locator, type Page } from '@playwright/test'
import { api, newDevice, registerThroughUi } from './helpers'

// 验收标准：每个操作另一台设备 1 秒内看到
const WITHIN_ONE_SECOND = { timeout: 1_000 }

/** 正文里有这段文字的消息（引用里出现的不算） */
const messageRow = (page: Page, text: string): Locator =>
  page.locator('.msg-scroll .msg', { hasText: text }).filter({ hasNot: page.locator('.quote', { hasText: text }) })

test('two people chat in real time: message, mention, reaction, quote reply, edit, recall', async ({ browser }) => {
  // 陈晨：在页面上注册、建团队、生成邀请链接
  const a = await newDevice(browser)
  await registerThroughUi(a.page, '陈晨')
  // 新账号先到欢迎页：可以用邀请链接加入，也可以自己建团队
  await expect(a.page.getByRole('heading', { name: '欢迎，陈晨' })).toBeVisible()
  await a.page.getByRole('region', { name: '自己建一个团队' }).getByRole('link', { name: '创建团队' }).click()
  await a.page.getByLabel('团队名').fill('端到端团队')
  await a.page.getByRole('button', { name: '创建团队' }).click()
  await expect(a.page.getByRole('heading', { name: '端到端团队' })).toBeVisible()
  const teamId = a.page.url().split('/t/')[1].split('/')[0]
  const invite = await api<{ url: string }>(a.page, 'POST', `/api/teams/${teamId}/invites`, { role: 'member', expiresInHours: 24 })

  // 王芳：另一台设备注册，在欢迎页粘贴邀请链接加入
  const b = await newDevice(browser)
  await registerThroughUi(b.page, '王芳')
  await expect(b.page.getByRole('heading', { name: '欢迎，王芳' })).toBeVisible()
  await b.page.getByRole('textbox', { name: '邀请链接' }).fill(invite.url)
  await b.page.getByRole('button', { name: '打开邀请' }).click()
  await expect(b.page.getByText(/将以 王芳/)).toBeVisible()
  await b.page.getByRole('button', { name: /加入/ }).click()
  await expect(b.page.getByRole('heading', { name: '端到端团队' })).toBeVisible()

  // 两人都打开默认频道
  for (const device of [a, b]) {
    await device.page.goto(`/t/${teamId}`)
    await device.page.locator('.convo-item').first().click()
    await expect(device.page.getByRole('heading', { name: '综合', level: 1 })).toBeVisible()
  }

  // 1. 陈晨发消息并 @王芳：王芳 1 秒内看到，自己的名字被标出来
  const composerA = a.page.getByRole('combobox', { name: '发消息到 #综合' })
  await composerA.fill('发布前请看一下 @王')
  await expect(a.page.getByRole('option', { name: '王芳' })).toBeVisible()
  await a.page.keyboard.press('Enter')
  await a.page.keyboard.press('Enter')
  const rowB = messageRow(b.page, '发布前请看一下')
  await expect(rowB).toBeVisible(WITHIN_ONE_SECOND)
  await expect(rowB.locator('.mention.is-me')).toHaveText('@王芳')
  // 发的人自己看到的是普通文字
  await expect(messageRow(a.page, '发布前请看一下').locator('.mention')).toHaveCount(0)

  // 2. 王芳加表情：陈晨 1 秒内看到
  await rowB.hover()
  await rowB.getByRole('button', { name: '加表情' }).click()
  await b.page.getByRole('button', { name: '🎉' }).click()
  const rowA = messageRow(a.page, '发布前请看一下')
  await expect(rowA.locator('.reaction')).toContainText('🎉', WITHIN_ONE_SECOND)

  // 3. 王芳引用回复：回复直接出现在聊天里，陈晨 1 秒内看到，带着原消息的引用
  await rowB.hover()
  await rowB.getByRole('button', { name: '回复', exact: true }).click()
  await expect(b.page.locator('.reply-bar')).toContainText('回复 陈晨')
  const composerB = b.page.getByRole('combobox', { name: '发消息到 #综合' })
  await expect(composerB).toBeFocused()
  await composerB.fill('收到，今晚看')
  await composerB.press('Enter')
  await expect(b.page.locator('.reply-bar')).toHaveCount(0)
  const replyA = messageRow(a.page, '收到，今晚看')
  await expect(replyA.locator('.quote')).toContainText('发布前请看一下', WITHIN_ONE_SECOND)

  // 4. 陈晨编辑：王芳 1 秒内看到新内容和「已编辑」，引用里的内容也跟着变
  await rowA.hover()
  await rowA.getByRole('button', { name: '编辑' }).click()
  const editBox = rowA.locator('.msg-edit textarea')
  await editBox.fill('发布前请看一下 @王芳（周五前）')
  await editBox.press('Enter')
  const editedB = messageRow(b.page, '（周五前）')
  await expect(editedB).toBeVisible(WITHIN_ONE_SECOND)
  await expect(editedB.locator('.msg-edited')).toBeVisible()
  await expect(messageRow(b.page, '收到，今晚看').locator('.quote')).toContainText('（周五前）')

  // 5. 陈晨撤回：王芳 1 秒内看到「撤回了一条消息」，回复还在，引用显示原消息已撤回
  const editedA = messageRow(a.page, '（周五前）')
  await editedA.hover()
  await editedA.getByRole('button', { name: '撤回' }).click()
  await a.page.getByRole('dialog').getByRole('button', { name: '撤回' }).click()
  await expect(b.page.locator('.msg-scroll').getByText('陈晨 撤回了一条消息')).toBeVisible(WITHIN_ONE_SECOND)
  await expect(messageRow(b.page, '收到，今晚看').locator('.quote')).toContainText('原消息已撤回')

  await a.context.close()
  await b.context.close()
})
