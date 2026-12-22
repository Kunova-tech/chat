import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, pickFromMoreMenu, signInThroughUi, startChatThroughUi } from './helpers'

// 只对自己删除：甲、乙私聊。乙删掉甲的一条（只是乙看不到）；甲删自己的一条时选「为所有人撤回」或「只对我删除」；
// 乙清空聊天记录：聊天还在乙的列表里，只是以前的消息没了；乙再「删除聊天」：从乙的列表里拿掉，甲再发一条时重新出现。
// 甲的另一台设备跟着同步。

test.use({ viewport: { width: 1280, height: 800 } })

const send = async (page: Page, to: string, text: string) => {
  await page.getByPlaceholder(`发消息给 ${to}`).fill(text)
  await page.keyboard.press('Enter')
  await expect(page.locator('.msg', { hasText: text })).toBeVisible()
}

const openMore = async (page: Page, text: string) => {
  const row = page.locator('.msg', { hasText: text })
  await row.locator('.msg-body').hover()
  await row.getByRole('button', { name: '更多' }).click()
  return page.getByRole('menu', { name: '消息操作' })
}

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

test('delete for me, recall for everyone, clear chat history, delete chat', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)

  const a = (await newDevice(browser)).page
  const a2 = (await newDevice(browser)).page
  const b = (await newDevice(browser)).page
  await signInThroughUi(a, userA.email, userA.password)
  await signInThroughUi(a2, userA.email, userA.password)
  await signInThroughUi(b, userB.email, userB.password)

  await startChatThroughUi(a, [userB.email])
  const first = `第一条 ${stamp}`
  const second = `第二条 ${stamp}`
  const third = `第三条 ${stamp}`
  await send(a, nameB, first)
  await send(a, nameB, second)
  await send(a, nameB, third)
  await b.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.locator('.msg', { hasText: third })).toBeVisible()
  await a2.locator('.convo-item', { hasText: nameB }).click()
  await expect(a2.locator('.msg', { hasText: third })).toBeVisible()

  // 乙删甲的消息：只能只对自己删
  const menuB = await openMore(b, first)
  await shot(b, '1-menu-others-message')
  await menuB.getByRole('menuitem', { name: '删除' }).click()
  const boxB = b.getByRole('dialog', { name: '删除这条消息？' })
  await expect(boxB.getByRole('button', { name: '为所有人撤回' })).toHaveCount(0)
  await shot(b, '2-dialog-others-message')
  await boxB.getByRole('button', { name: '删除' }).click()
  await expect(b.locator('.msg', { hasText: first })).toHaveCount(0)
  // 甲照常看得到
  await expect(a.locator('.msg', { hasText: first })).toBeVisible()

  // 甲删自己的：弹窗里两个选择
  const menuA = await openMore(a, second)
  await menuA.getByRole('menuitem', { name: '删除' }).click()
  const boxA = a.getByRole('dialog', { name: '删除这条消息？' })
  await expect(boxA.getByRole('button', { name: '为所有人撤回' })).toBeVisible()
  await shot(a, '3-dialog-my-message')
  await boxA.getByRole('button', { name: '只对我删除' }).click()
  await expect(a.locator('.msg', { hasText: second })).toHaveCount(0)
  // 甲的另一台设备跟着消失，乙还看得到
  await expect(a2.locator('.msg', { hasText: second })).toHaveCount(0)
  await expect(b.locator('.msg', { hasText: second })).toBeVisible()

  // 为所有人撤回：两边都变成「撤回了一条消息」
  const menuA2 = await openMore(a, third)
  await menuA2.getByRole('menuitem', { name: '删除' }).click()
  await a.getByRole('dialog', { name: '删除这条消息？' }).getByRole('button', { name: '为所有人撤回' }).click()
  await expect(b.locator('.msg', { hasText: third })).toHaveCount(0)
  await expect(b.getByText(`${nameA} 撤回了一条消息`)).toBeVisible()

  // 刷新以后，删掉的还是不在
  await b.reload()
  await expect(b.locator('.msg', { hasText: second })).toBeVisible()
  await expect(b.locator('.msg', { hasText: first })).toHaveCount(0)

  // 乙清空聊天记录
  await pickFromMoreMenu(b, '清空聊天记录')
  const clearBox = b.getByRole('dialog', { name: '清空聊天记录？' })
  await shot(b, '4-clear-dialog')
  await clearBox.getByRole('button', { name: '清空' }).click()
  await expect(clearBox).toBeHidden()
  // 还在这个聊天里，列表里也还有甲，只是消息没了
  await expect(b.locator('.msg', { hasText: second })).toHaveCount(0)
  await expect(b.locator('.convo-item', { hasText: nameA })).toBeVisible()
  await shot(b, '5-after-clear')
  // 甲不受影响
  await expect(a2.locator('.msg', { hasText: first })).toBeVisible()

  // 甲再发一条：乙照常收到
  const fourth = `第四条 ${stamp}`
  await send(a, nameB, fourth)
  await expect(b.locator('.msg', { hasText: fourth })).toBeVisible()
  await expect(b.getByText('你清空了之前的聊天记录')).toBeVisible()
  await b.reload()
  await expect(b.locator('.msg', { hasText: fourth })).toBeVisible()
  await expect(b.locator('.msg', { hasText: second })).toHaveCount(0)
  await shot(b, '6-new-message-after-clear')

  // 乙删除聊天：回到聊天首页，列表里没有甲了（刷新以后也没有）
  await pickFromMoreMenu(b, '删除聊天')
  await b.getByRole('dialog', { name: '删除这个聊天？' }).getByRole('button', { name: '删除' }).click()
  await expect(b.locator('.convo-item', { hasText: nameA })).toHaveCount(0)
  await b.goto('/chat')
  await expect(b.locator('.convo-item', { hasText: nameA })).toHaveCount(0)
  await shot(b, '7-after-delete-chat')

  // 甲再发一条：回到乙的列表里，以前的记录还是清空的
  const fifth = `第五条 ${stamp}`
  await send(a, nameB, fifth)
  await b.locator('.convo-item', { hasText: nameA }).click()
  await expect(b.locator('.msg', { hasText: fifth })).toBeVisible()
  await expect(b.locator('.msg', { hasText: fourth })).toHaveCount(0)
})
