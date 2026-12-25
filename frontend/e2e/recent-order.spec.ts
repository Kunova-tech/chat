import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiDevice, newDevice, newEmployee, orderSaved, pickFromMoreMenu, signInThroughUi, startChatThroughUi } from './helpers'

// 「最近」也能拖着排顺序：排过以后有新消息的聊天和新聊天都到最上面，没新消息的留在拖过的位置，「按时间排」回到自动排序

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

/**
 * 用鼠标分步拖到目标的上边（先动超过 5px 才会启动拖动）。目标在拿起以后再量：置顶是空的时候，拿起那一刻会冒出
 * 「置顶」的空框，把列表往下推，人是看着推完的样子去放的。holding：松手前做点什么
 */
async function dragAbove(page: Page, from: Locator, to: Locator, holding?: () => Promise<void>) {
  const a = (await from.boundingBox())!
  const x = a.x + a.width / 2
  await page.mouse.move(x, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, a.y + a.height / 2 - 8, { steps: 3 })
  await page.waitForTimeout(100)
  const b = (await to.boundingBox())!
  await page.mouse.move(x, b.y + 3, { steps: 15 })
  await holding?.()
  await orderSaved(page, () => page.mouse.up())
  // dnd-kit 放下后 50ms 内会吞掉所有点击（防止松手被当成点了这一项）：等它撤掉，下一步马上点别的按钮才点得到
  await page.waitForTimeout(80)
}

/** 以这个同事的身份给我发一条消息（没有私聊就开一个） */
async function messageFrom(person: { email: string; password: string }, meId: string, body: string) {
  const device = await apiDevice()
  await device.login(person.email, person.password)
  const chat = await device.post<{ id: string }>('/api/chats', { userIds: [meId] })
  await device.post(`/api/conversations/${chat.id}/messages`, { clientMsgId: crypto.randomUUID(), body })
  await device.dispose()
}

test('Recent can be reordered by dragging; a chat with a new message and a new chat go on top, Sort by time goes back', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `排最近 ${stamp}`)
  const [nameA, nameB, nameC, nameD] = ['甲', '乙', '丙', '丁'].map((n) => `${n}友 ${stamp}`)
  const a = await newEmployee(request, nameA)
  const b = await newEmployee(request, nameB)
  const c = await newEmployee(request, nameC)
  const d = await newEmployee(request, nameD)

  const { context, page } = await newDevice(browser)
  await signInThroughUi(page, me.email, me.password)
  // 依次和甲、乙、丙说话：按时间是丙、乙、甲
  for (const [person, name] of [[a, nameA], [b, nameB], [c, nameC]] as const) {
    await startChatThroughUi(page, [person.email])
    await page.getByPlaceholder(`发消息给 ${name}`).fill('你好')
    await page.keyboard.press('Enter')
    await expect(page.getByText('你好').last()).toBeVisible()
  }
  await page.goto('/chat')

  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem').filter({ hasNotText: '我的笔记' })
  const item = (name: string) => recentList.filter({ hasText: name })
  const sortByTime = page.getByRole('button', { name: '按时间排' })
  await expect(recentList).toHaveText([new RegExp(nameC), new RegExp(nameB), new RegExp(nameA)])
  await expect(sortByTime).toHaveCount(0)

  // 把最下面的甲拖到最上面：拿着的时候丙、乙往下让开
  await dragAbove(page, item(nameA), item(nameC), async () => {
    await expect(item(nameC)).toHaveCSS('transform', /^matrix\(1, 0, 0, 1, 0, [45]\d(\.\d+)?\)$/)
    await page.waitForTimeout(200)
    await shot(page, 'recent-dragging')
  })
  await expect(recentList).toHaveText([new RegExp(nameA), new RegExp(nameC), new RegExp(nameB)])
  await expect(sortByTime).toBeVisible()
  await shot(page, 'recent-manual')

  // 刷新后还在（存到了服务器）
  await page.reload()
  await expect(recentList).toHaveText([new RegExp(nameA), new RegExp(nameC), new RegExp(nameB)])

  // 乙发来新消息：乙跳到最上面、变成未读（2026-12-14 起手动排过也一样，e4f3c22）；没新消息的甲、丙留在拖过的位置
  await messageFrom(b, me.id, '有空吗')
  await expect(item(nameB).locator('.convo-item')).toHaveClass(/is-unread/)
  await expect(recentList).toHaveText([new RegExp(nameB), new RegExp(nameA), new RegExp(nameC)])
  await expect(sortByTime).toBeVisible()

  // 丁新开一个聊天找我：也放在最上面（比乙新，排在乙前面）
  await messageFrom(d, me.id, '我是新来的')
  await expect(recentList).toHaveText([new RegExp(nameD), new RegExp(nameB), new RegExp(nameA), new RegExp(nameC)])

  // 按时间排：回到最新消息在前（丁、乙、丙、甲），按钮不见了
  await orderSaved(page, () => sortByTime.click())
  await expect(recentList).toHaveText([new RegExp(nameD), new RegExp(nameB), new RegExp(nameC), new RegExp(nameA)])
  await expect(sortByTime).toHaveCount(0)
  await page.reload()
  await expect(recentList).toHaveText([new RegExp(nameD), new RegExp(nameB), new RegExp(nameC), new RegExp(nameA)])

  await context.close()
})

test('after ordering Recent, dragging a pinned chat down lands where it is dropped', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `落点 ${stamp}`)
  const [nameA, nameB, nameC] = ['戊', '己', '庚'].map((n) => `${n}友 ${stamp}`)
  const a = await newEmployee(request, nameA)
  const b = await newEmployee(request, nameB)
  const c = await newEmployee(request, nameC)

  const { context, page } = await newDevice(browser)
  await signInThroughUi(page, me.email, me.password)
  for (const person of [a, b, c]) await startChatThroughUi(page, [person.email])
  // 庚置顶（最后开的那个就在当前页面上）
  await pickFromMoreMenu(page, '置顶这个会话')
  await page.goto('/chat')

  const pinnedList = page.getByRole('region', { name: '已置顶' }).getByRole('listitem')
  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem').filter({ hasNotText: '我的笔记' })
  await expect(pinnedList).toHaveText([new RegExp(nameC)])

  // 先手动排一次「最近」：戊在上
  await dragAbove(page, recentList.filter({ hasText: nameA }), recentList.filter({ hasText: nameB }))
  await expect(recentList).toHaveText([new RegExp(nameA), new RegExp(nameB)])

  // 把置顶的庚拖到己的上边：取消置顶，落在戊和己中间；拿着的时候己往下让开
  await dragAbove(page, pinnedList.filter({ hasText: nameC }), recentList.filter({ hasText: nameB }), async () => {
    await expect(recentList.filter({ hasText: nameB })).toHaveCSS('transform', /^matrix\(1, 0, 0, 1, 0, [45]\d(\.\d+)?\)$/)
  })
  await expect(page.getByRole('region', { name: '已置顶' })).toHaveCount(0)
  await expect(recentList).toHaveText([new RegExp(nameA), new RegExp(nameC), new RegExp(nameB)])
  await page.reload()
  await expect(recentList).toHaveText([new RegExp(nameA), new RegExp(nameC), new RegExp(nameB)])
  await context.close()
})

/** 用 CDP 发真的触屏事件：按下、等一会儿（长按拿起）、量目标（拿起后列表可能被推下去）、分步移动、抬起 */
async function touchDrag(page: Page, from: Locator, to: Locator) {
  const box = (await from.boundingBox())!
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  await send('touchStart', [at])
  await page.waitForTimeout(450)
  const toY = (await to.boundingBox())!.y + 3
  const steps = 12
  for (let i = 1; i <= steps; i++) {
    await send('touchMove', [{ x: at.x, y: at.y + ((toY - at.y) * i) / steps }])
    await page.waitForTimeout(16)
  }
  await orderSaved(page, () => send('touchEnd', []))
}

test('on a phone, long-press and drag reorders Recent', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `触排 ${stamp}`)
  const nameA = `触辛 ${stamp}`
  const nameB = `触壬 ${stamp}`
  const a = await newEmployee(request, nameA)
  const b = await newEmployee(request, nameB)
  await messageFrom(a, me.id, '一')
  await messageFrom(b, me.id, '二')

  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')

  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem').filter({ hasNotText: '我的笔记' })
  await expect(recentList).toHaveText([new RegExp(nameB), new RegExp(nameA)])

  await touchDrag(page, recentList.filter({ hasText: nameA }), recentList.filter({ hasText: nameB }))
  await expect(recentList).toHaveText([new RegExp(nameA), new RegExp(nameB)])
  await page.waitForTimeout(300)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await shot(page, 'recent-phone')

  await page.reload()
  await expect(recentList).toHaveText([new RegExp(nameA), new RegExp(nameB)])
  await context.close()
})
