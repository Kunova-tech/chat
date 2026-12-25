import { expect, test, type Locator, type Page } from '@playwright/test'
import { newDevice, newEmployee, orderSaved, pickFromMoreMenu, signInThroughUi, startChatThroughUi } from './helpers'

// 置顶的聊天可以拖着排顺序：拖到上面、刷新还在；拖到「最近」就取消置顶

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

/** 用鼠标分步拖：先动超过 5px 才会启动拖动，再一路移到目标，最后松手。holding：松手前（还拿着的时候）做点什么 */
async function dragTo(page: Page, from: Locator, to: Locator, where: 'top' | 'middle' = 'middle', holding?: () => Promise<void>) {
  // 上一次放下后列表还在重画：等两头都在屏幕上再量（不然 boundingBox 是 null）
  await expect(from).toBeVisible()
  await expect(to).toBeVisible()
  await from.scrollIntoViewIfNeeded()
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  const x = a.x + a.width / 2
  await page.mouse.move(x, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, a.y + a.height / 2 + 8, { steps: 3 })
  const targetY = where === 'top' ? b.y + 3 : b.y + b.height / 2
  await page.mouse.move(x, targetY, { steps: 15 })
  await holding?.()
  await orderSaved(page, () => page.mouse.up())
  // dnd-kit 放下后 50ms 内会吞掉所有点击（防止松手被当成点了这一项）：等它撤掉，下一步马上点别的按钮才点得到
  await page.waitForTimeout(80)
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
  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem').filter({ hasNotText: '我的笔记' })
  const item = (list: Locator, name: string) => list.filter({ hasText: name })

  // 开两个私聊，各自点头部的图钉置顶：后置顶的在最上面
  for (const [user, name] of [[a, nameA], [b, nameB]] as const) {
    await startChatThroughUi(page, [user.email])
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
    await pickFromMoreMenu(page, '置顶这个会话')
    await expect(item(pinnedList, name)).toBeVisible()
  }
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameA)])

  // 鼠标移到置顶的项上，左边出现把手
  await item(pinnedList, nameA).hover()
  await expect(item(pinnedList, nameA).locator('.convo-grip')).toHaveCSS('opacity', '0.85')
  await shot(page, 'pin-grip-hover')

  // 把下面的甲拖到上面：拿着的时候它浮起来跟着手、乙让开；松手后甲在前
  await dragTo(page, item(pinnedList, nameA), item(pinnedList, nameB), 'top', async () => {
    await expect(page.locator('.convo-list li.is-dragging')).toContainText(nameA)
    await page.waitForTimeout(200)
    await shot(page, 'pin-dragging')
  })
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

test('a chat in Recent can be dragged into an empty Pinned, and it stays under the pointer while dragging', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `拖入 ${stamp}`)
  const nameA = `丙同事 ${stamp}`
  const nameB = `丁同事 ${stamp}`
  const nameC = `戊同事 ${stamp}`
  const a = await newEmployee(request, nameA)
  const b = await newEmployee(request, nameB)
  const c = await newEmployee(request, nameC)

  const { context, page } = await newDevice(browser)
  await signInThroughUi(page, me.email, me.password)
  await startChatThroughUi(page, [c.email])
  await startChatThroughUi(page, [a.email])
  await startChatThroughUi(page, [b.email])
  await page.goto('/chat')

  const pinnedList = page.getByRole('region', { name: '已置顶' }).getByRole('listitem')
  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem').filter({ hasNotText: '我的笔记' })
  // 刚打开时先显示本机缓存的列表，服务器的到了可能多出一个、往下挤一格：等顺序定了再量位置，不然按下去的是别的聊天
  await expect(recentList).toHaveText([new RegExp(nameB), new RegExp(nameA), new RegExp(nameC)])
  await expect(page.getByRole('region', { name: '已置顶' })).toHaveCount(0)

  // 拖丙往上：拿起后才出现「置顶」的空框（把列表往下推），拖着的项还得在手底下
  const from = recentList.filter({ hasText: nameA })
  const a0 = (await from.boundingBox())!
  const x = a0.x + a0.width / 2
  await page.mouse.move(x, a0.y + a0.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, a0.y + a0.height / 2 - 8, { steps: 3 })
  const zone = page.locator('.convo-drop-empty')
  await expect(zone).toBeVisible()
  const z = (await zone.boundingBox())!
  await page.mouse.move(x, z.y + z.height / 2, { steps: 15 })
  const held = (await page.locator('.convo-list li.is-dragging').boundingBox())!
  expect(Math.abs(held.y + held.height / 2 - (z.y + z.height / 2))).toBeLessThan(6)
  await shot(page, 'pin-drag-from-recent')
  await orderSaved(page, () => page.mouse.up())

  await expect(pinnedList).toHaveText([new RegExp(nameA)])
  await expect(recentList).toHaveText([new RegExp(nameB), new RegExp(nameC)])

  // 置顶已经有一项时，把丁拖到丙的上边：排到丙前面
  await dragTo(page, recentList.filter({ hasText: nameB }), pinnedList.filter({ hasText: nameA }), 'top')
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameA)])

  // 把戊拖到丁和丙中间：拿着的时候丙往下让出位置、丁不动；松手后戊在中间（先等上一次放下的动画走完再量位置）
  await page.waitForTimeout(400)
  const pinnedB = pinnedList.filter({ hasText: nameB })
  const pinnedA = pinnedList.filter({ hasText: nameA })
  await dragTo(page, recentList.filter({ hasText: nameC }), pinnedA, 'top', async () => {
    await expect(pinnedA).toHaveCSS('transform', /^matrix\(1, 0, 0, 1, 0, [45]\d\)$/)
    await expect(pinnedB).toHaveCSS('transform', 'none')
    await page.waitForTimeout(200)
    await shot(page, 'pin-drag-make-room')
  })
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameC), new RegExp(nameA)])

  await page.reload()
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameC), new RegExp(nameA)])
  await context.close()
})

/** 用 CDP 发真的触屏事件：按下、等一会儿（长按）、分步移动、抬起。steps 为空就是按住不动 */
async function touchGesture(page: Page, at: { x: number; y: number }, to?: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  await send('touchStart', [at])
  await page.waitForTimeout(450)
  if (to) {
    const steps = 12
    for (let i = 1; i <= steps; i++) {
      await send('touchMove', [{ x: at.x + ((to.x - at.x) * i) / steps, y: at.y + ((to.y - at.y) * i) / steps }])
      await page.waitForTimeout(16)
    }
  }
  // 拖了才会存，按住不动的不会
  if (to) await orderSaved(page, () => send('touchEnd', []))
  else await send('touchEnd', [])
}

// 手机上点聊天头部的 ⋯ 打开「聊天资料」页，「置顶」是那里的一个按钮；点完回到聊天
async function pinFromMenu(page: Page) {
  await page.locator('.convo-head').getByRole('button', { name: '更多操作' }).click()
  await expect(page.getByRole('heading', { name: '聊天资料', level: 1 })).toBeVisible()
  await page.getByRole('group', { name: '更多操作' }).getByRole('button', { name: '置顶', exact: true }).click()
  await expect(page.getByRole('group', { name: '更多操作' }).getByRole('button', { name: '取消置顶' })).toBeVisible()
  await page.getByRole('link', { name: '返回' }).click()
  await expect(page.getByRole('heading', { name: '聊天资料', level: 1 })).toHaveCount(0)
}

test('on a phone, long-press then drag reorders pinned chats; long-press without moving opens the menu', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `触屏 ${stamp}`)
  const nameA = `触甲 ${stamp}`
  const nameB = `触乙 ${stamp}`
  const a = await newEmployee(request, nameA)
  const b = await newEmployee(request, nameB)

  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')

  const pinnedList = page.getByRole('region', { name: '已置顶' }).getByRole('listitem')
  const item = (name: string) => pinnedList.filter({ hasText: name })
  for (const [user, name] of [[a, nameA], [b, nameB]] as const) {
    await startChatThroughUi(page, [user.email])
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
    await pinFromMenu(page)
    await page.getByRole('link', { name: '返回' }).click()
    await expect(item(name)).toBeVisible()
  }
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameA)])

  const centre = async (name: string) => {
    const box = (await item(name).boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: box.y, left: box.x }
  }

  // 长按甲、不动、抬起：打开菜单，顺序不变
  const a0 = await centre(nameA)
  await touchGesture(page, a0)
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameA)])
  // 点菜单外面的空白处关掉它（触屏上松手后焦点会回到链接上，不靠 Esc）
  await page.touchscreen.tap(5, 5)
  await expect(page.getByRole('menu')).toHaveCount(0)

  // 手机上置顶是一排方块：长按甲往左拖到乙的左边，甲排到前面，而且拖完不会弹菜单
  const b0 = await centre(nameB)
  await touchGesture(page, a0, { x: b0.left + 3, y: b0.y })
  await expect(pinnedList).toHaveText([new RegExp(nameA), new RegExp(nameB)])
  await page.waitForTimeout(300)
  await expect(page.getByRole('menu')).toHaveCount(0)

  // 刷新后还在：真的存到了服务器
  await page.reload()
  await expect(pinnedList).toHaveText([new RegExp(nameA), new RegExp(nameB)])

  await context.close()
})

test('on a phone, long-press a chat in Recent and drag it into Pinned', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `触拖 ${stamp}`)
  const nameA = `触丙 ${stamp}`
  const nameB = `触丁 ${stamp}`
  const a = await newEmployee(request, nameA)
  const b = await newEmployee(request, nameB)

  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')

  // 丙置顶，丁留在「最近」
  await startChatThroughUi(page, [a.email])
  await pinFromMenu(page)
  await page.getByRole('link', { name: '返回' }).click()
  await startChatThroughUi(page, [b.email])
  await page.getByRole('link', { name: '返回' }).click()

  const pinnedList = page.getByRole('region', { name: '已置顶' }).getByRole('listitem')
  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem').filter({ hasNotText: '我的笔记' })
  await expect(pinnedList).toHaveText([new RegExp(nameA)])
  await expect(recentList.filter({ hasText: nameB })).toBeVisible()

  // 长按丁、拖到丙的上边：丁进置顶、排在丙前面，拖完不弹菜单
  const from = (await recentList.filter({ hasText: nameB }).boundingBox())!
  const to = (await pinnedList.filter({ hasText: nameA }).boundingBox())!
  await touchGesture(page, { x: from.x + from.width / 2, y: from.y + from.height / 2 }, { x: 0, y: to.y + 3 })
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameA)])
  await page.waitForTimeout(300)
  await expect(page.getByRole('menu')).toHaveCount(0)

  await page.reload()
  await expect(pinnedList).toHaveText([new RegExp(nameB), new RegExp(nameA)])
  await context.close()
})
