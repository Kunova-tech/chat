import { expect, test, type Locator, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 验收标准：每个操作另一台设备 1 秒内看到
const WITHIN_ONE_SECOND = { timeout: 1_000 }

/** 正文里有这段文字的消息（引用里出现的不算） */
const messageRow = (page: Page, text: string): Locator =>
  page.locator('.msg-scroll .msg', { hasText: text }).filter({ hasNot: page.locator('.quote', { hasText: text }) })

test('two people chat in real time: message, mention, reaction, quote reply, edit, recall', async ({ browser, request }) => {
  // 两个人都是管理员新加的员工（都在 kunzz 里），不在任何团队，名字带时间戳，不和上次跑的撞
  const stamp = Date.now()
  const nameA = `陈晨 ${stamp}`
  const nameB = `王芳 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  // 两人都登录，都不在任何团队里。陈晨点「新聊天」找到王芳，王芳的聊天列表里自己冒出这个聊天
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)
  await expect(a.page).toHaveURL(/\/chat/)
  await startChatThroughUi(a.page, [userB.email])
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  await expect(a.page.getByRole('heading', { name: nameB, level: 1 })).toBeVisible()
  await b.page.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.page.getByRole('heading', { name: nameA, level: 1 })).toBeVisible()

  // 1. 陈晨发消息并 @王芳：王芳 1 秒内看到，自己的名字被标出来
  const composerA = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await composerA.fill('发布前请看一下 @王')
  await expect(a.page.getByRole('option', { name: nameB })).toBeVisible()
  await a.page.keyboard.press('Enter')
  await a.page.keyboard.press('Enter')
  const rowB = messageRow(b.page, '发布前请看一下')
  await expect(rowB).toBeVisible(WITHIN_ONE_SECOND)
  await expect(rowB.locator('.mention.is-me')).toHaveText(`@${nameB}`)
  // 发的人自己看到的是普通文字
  await expect(messageRow(a.page, '发布前请看一下').locator('.mention')).toHaveCount(0)

  // 2. 王芳加表情：陈晨 1 秒内看到
  await rowB.locator('.msg-body').hover()
  await rowB.getByRole('button', { name: '加表情' }).click()
  await b.page.getByRole('group', { name: '加表情' }).getByRole('button', { name: '🎉' }).first().click()
  const rowA = messageRow(a.page, '发布前请看一下')
  await expect(rowA.locator('.reaction')).toContainText('🎉', WITHIN_ONE_SECOND)

  // 3. 王芳引用回复：回复直接出现在聊天里，陈晨 1 秒内看到，带着原消息的引用
  await rowB.locator('.msg-body').hover()
  await rowB.getByRole('button', { name: '更多' }).click()
  await b.page.getByRole('menuitem', { name: '回复' }).click()
  await expect(b.page.locator('.reply-bar')).toContainText(`回复 ${nameA}`)
  const composerB = b.page.getByRole('combobox', { name: `发消息给 ${nameA}` })
  await expect(composerB).toBeFocused()
  await composerB.fill('收到，今晚看')
  await composerB.press('Enter')
  await expect(b.page.locator('.reply-bar')).toHaveCount(0)
  const replyA = messageRow(a.page, '收到，今晚看')
  await expect(replyA.locator('.quote')).toContainText('发布前请看一下', WITHIN_ONE_SECOND)

  // 4. 陈晨编辑（在底部输入框里改）：王芳 1 秒内看到新内容和「编辑于 …」，引用里的内容也跟着变；点它看得到改之前的
  await rowA.locator('.msg-body').hover()
  await rowA.getByRole('button', { name: '更多' }).click()
  await a.page.getByRole('menuitem', { name: '编辑' }).click()
  await expect(a.page.locator('.reply-bar.is-edit')).toContainText('编辑消息')
  const editBox = a.page.getByRole('combobox', { name: `发消息给 ${nameB}` })
  await expect(editBox).toBeFocused()
  await editBox.fill(`发布前请看一下 @${nameB}（周五前）`)
  await editBox.press('Enter')
  await expect(a.page.locator('.reply-bar.is-edit')).toHaveCount(0)
  const editedB = messageRow(b.page, '（周五前）')
  await expect(editedB).toBeVisible(WITHIN_ONE_SECOND)
  await expect(editedB.locator('.msg-edited')).toBeVisible()
  await expect(messageRow(b.page, '收到，今晚看').locator('.quote')).toContainText('（周五前）')
  await editedB.locator('.msg-edited').click()
  const historyB = b.page.getByRole('dialog', { name: '编辑记录' })
  // 一页一版：先是现在的，往后翻一页是原文
  const versionB = historyB.getByRole('article')
  await expect(historyB.locator('.edit-history-count')).toHaveText('1 / 2')
  await expect(versionB).toContainText('（周五前）')
  await historyB.getByRole('button', { name: '更早一版' }).click()
  await expect(versionB).toContainText('原文')
  await expect(versionB).not.toContainText('（周五前）')
  await historyB.press('Escape')

  // 5. 陈晨撤回：王芳 1 秒内看到「撤回了一条消息」，回复还在，引用显示原消息已撤回
  const editedA = messageRow(a.page, '（周五前）')
  await editedA.locator('.msg-body').hover()
  await editedA.getByRole('button', { name: '更多' }).click()
  // 菜单里是「删除」，自己 24 小时内的消息在弹窗里选「为所有人撤回」
  await a.page.getByRole('menuitem', { name: '删除' }).click()
  await a.page.getByRole('dialog').getByRole('button', { name: '为所有人撤回' }).click()
  await expect(b.page.locator('.msg-scroll').getByText(`${nameA} 撤回了一条消息`)).toBeVisible(WITHIN_ONE_SECOND)
  await expect(messageRow(b.page, '收到，今晚看').locator('.quote')).toContainText('原消息已撤回')

  await a.context.close()
  await b.context.close()
})
