import { expect, test, type Locator, type Page } from '@playwright/test'
import { api, newDevice, registerThroughUi } from './helpers'

// 验收标准：每个操作另一台设备 1 秒内看到
const WITHIN_ONE_SECOND = { timeout: 1_000 }

const messageRow = (page: Page, text: string): Locator => page.locator('.msg-scroll .msg', { hasText: text })

test('two people chat in real time: message, mention, reaction, thread, edit, recall', async ({ browser }) => {
  // 陈晨：在页面上注册、建团队、生成邀请链接
  const a = await newDevice(browser)
  await registerThroughUi(a.page, '陈晨')
  await a.page.getByLabel('团队名').fill('端到端团队')
  await a.page.getByRole('button', { name: '创建团队' }).click()
  await expect(a.page.getByRole('heading', { name: '端到端团队' })).toBeVisible()
  const teamId = a.page.url().split('/t/')[1].split('/')[0]
  const invite = await api<{ url: string }>(a.page, 'POST', `/api/teams/${teamId}/invites`, { role: 'member', expiresInHours: 24 })

  // 王芳：另一台设备注册，打开邀请链接加入
  const b = await newDevice(browser)
  await registerThroughUi(b.page, '王芳')
  await b.page.goto(`/invite/${invite.url.split('/').pop()}`)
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

  // 2. 王芳加表情：陈晨 1 秒内看到
  await rowB.hover()
  await rowB.getByRole('button', { name: '加表情' }).click()
  await b.page.getByRole('button', { name: '🎉' }).click()
  const rowA = messageRow(a.page, '发布前请看一下')
  await expect(rowA.locator('.reaction')).toContainText('🎉', WITHIN_ONE_SECOND)

  // 3. 王芳在回复串里回复：陈晨 1 秒内看到回复数
  await rowB.hover()
  await rowB.getByRole('button', { name: '回复', exact: true }).click()
  const reply = b.page.getByRole('combobox', { name: '回复…' })
  await reply.fill('收到，今晚看')
  await reply.press('Enter')
  await expect(rowA.getByRole('button', { name: /1 条回复/ })).toBeVisible(WITHIN_ONE_SECOND)
  await rowA.getByRole('button', { name: /1 条回复/ }).click()
  await expect(a.page.locator('.thread')).toContainText('收到，今晚看')

  // 4. 陈晨编辑：王芳 1 秒内看到新内容和「已编辑」
  await a.page.keyboard.press('Escape')
  await rowA.hover()
  await rowA.getByRole('button', { name: '编辑' }).click()
  const editBox = rowA.locator('.msg-edit textarea')
  await editBox.fill('发布前请看一下 @王芳（周五前）')
  await editBox.press('Enter')
  const editedB = messageRow(b.page, '（周五前）')
  await expect(editedB).toBeVisible(WITHIN_ONE_SECOND)
  await expect(editedB.locator('.msg-edited')).toBeVisible()

  // 5. 陈晨撤回：王芳 1 秒内看到「撤回了一条消息」，回复串里的回复还在
  const editedA = messageRow(a.page, '（周五前）')
  await editedA.hover()
  await editedA.getByRole('button', { name: '撤回' }).click()
  await a.page.getByRole('dialog').getByRole('button', { name: '撤回' }).click()
  await expect(b.page.locator('.msg-scroll').getByText('陈晨 撤回了一条消息')).toBeVisible(WITHIN_ONE_SECOND)
  await expect(b.page.locator('.thread')).toContainText('收到，今晚看')

  await a.context.close()
  await b.context.close()
})
