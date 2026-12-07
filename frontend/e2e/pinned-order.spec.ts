import { expect, test, type Locator, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 置顶的聊天可以拖着排顺序：拖到上面、刷新还在；拖到「最近」就取消置顶

/** 用鼠标分步拖：先动超过 5px 才会启动拖动，再一路移到目标，最后松手 */
async function dragTo(page: Page, from: Locator, to: Locator, where: 'top' | 'middle' = 'middle') {
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  const x = a.x + a.width / 2
  await page.mouse.move(x, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, a.y + a.height / 2 + 8, { steps: 3 })
  const targetY = where === 'top' ? b.y + 3 : b.y + b.height / 2
  await page.mouse.move(x, targetY, { steps: 15 })
  await page.mouse.up()
}

test('pinned chats can be reordered by dragging, and dropping on Recent unpins', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `排序 ${stamp}`)
  const nameA = `甲同事 ${stamp}`
  const nameB = `乙同事 ${stamp}`
  const a = await newEmployee(request, nameA)
  const b = await newEmployee(request, nameB)

  const { context, page } = await newDevice(browser)
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')

  const pinnedList = page.getByRole('region', { name: '已置顶' }).getByRole('listitem')
  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem')
  const item = (list: Locator, name: string) => list.filter({ hasText: name })

  // 开两个私聊，各自点头部的图钉置顶：后置顶的在最上面
  for (const [user, name] of [[a, nameA], [b, nameB]] as const) {
    await startChatThroughUi(page, [user.email])
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
    await page.getByRole('button', { name: '置顶这个会话' }).click()
    await expect(item(pinnedList, name)).toBeVisible()
  }
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameA)])

  // 把下面的甲拖到上面：甲在前
  await dragTo(page, item(pinnedList, nameA), item(pinnedList, nameB), 'top')
  await expect(pinnedList).toHaveText([new RegExp(nameA), new RegExp(nameB)])

  // 刷新后顺序还在（已经存到服务器）
  await page.reload()
  await expect(pinnedList).toHaveText([new RegExp(nameA), new RegExp(nameB)])

  // 把乙拖到「最近」：不再在置顶里，出现在最近里
  await dragTo(page, item(pinnedList, nameB), page.getByRole('heading', { name: '最近' }))
  await expect(item(pinnedList, nameB)).toHaveCount(0)
  await expect(item(recentList, nameB)).toBeVisible()
  await expect(pinnedList).toHaveText([new RegExp(nameA)])

  // 刷新后仍然是这样
  await page.reload()
  await expect(item(pinnedList, nameB)).toHaveCount(0)
  await expect(item(recentList, nameB)).toBeVisible()
  await expect(item(pinnedList, nameA)).toBeVisible()

  await context.close()
})
