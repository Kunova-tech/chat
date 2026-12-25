import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// Teams 式的消息操作：移上去点表情、「更多」里转发 / 置顶 / 标为未读。
// 甲、乙私聊，甲和丙另有私聊；乙发一条，甲、乙各自操作，另一边在 1 秒级内看到结果。

test.use({ viewport: { width: 1280, height: 800 } })

const send = async (page: Page, to: string, text: string) => {
  await page.getByPlaceholder(`发消息给 ${to}`).fill(text)
  await page.keyboard.press('Enter')
  await expect(page.locator('.msg', { hasText: text })).toBeVisible()
}

/** 把鼠标移到这条消息上，返回它的行和浮出来的工具栏 */
const hoverMessage = async (page: Page, text: string) => {
  const row = page.locator('.msg', { hasText: text })
  await row.locator('.msg-body').hover()
  const toolbar = row.getByRole('toolbar', { name: '消息操作' })
  await expect(toolbar).toBeVisible()
  return { row, toolbar }
}

const openMore = async (page: Page, text: string) => {
  const { row } = await hoverMessage(page, text)
  // 点之前先把「更多」整个滚进来、等一帧：不然 Playwright 点的时候自己滚那一两像素，
  // 滚动事件晚一点到，正好把刚打开的菜单关掉（菜单一滚就关）
  const more = row.getByRole('button', { name: '更多' })
  await more.scrollIntoViewIfNeeded()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await more.click()
  return page.getByRole('menu', { name: '消息操作' })
}

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  // 等工具栏的淡入淡出走完，免得拍到半透明的
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

test('message actions: react, forward, pin and mark unread', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `甲 ${stamp}`
  const nameB = `乙 ${stamp}`
  const nameC = `丙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const userC = await newEmployee(request, nameC)

  const a = (await newDevice(browser)).page
  const b = (await newDevice(browser)).page
  const c = (await newDevice(browser)).page
  await signInThroughUi(a, userA.email, userA.password)
  await signInThroughUi(b, userB.email, userB.password)
  await signInThroughUi(c, userC.email, userC.password)

  // 甲、乙私聊：甲先说一句，乙在左栏点开后回一句
  await startChatThroughUi(a, [userB.email])
  const mineText = `甲的消息 ${stamp}`
  await send(a, nameB, mineText)
  await b.locator('.convo-item', { hasText: nameA }).click()
  const bText = `乙的消息 ${stamp}`
  await send(b, nameA, bText)
  await expect(a.locator('.msg', { hasText: bText })).toBeVisible()

  // 0. 鼠标停在同一行右边的空白处：不出工具栏，碰到气泡才出
  const bRow = a.locator('.msg', { hasText: bText })
  const rowBox = (await bRow.boundingBox())!
  const bubbleBox = (await bRow.locator('.msg-body').boundingBox())!
  const blankX = rowBox.x + rowBox.width - 20
  expect(blankX).toBeGreaterThan(bubbleBox.x + bubbleBox.width)
  await a.mouse.move(blankX, bubbleBox.y + bubbleBox.height / 2)
  await a.waitForTimeout(300)
  await expect(bRow.getByRole('toolbar', { name: '消息操作' })).toHaveCount(0)
  await shot(a, '0-blank-side')

  // 从气泡斜着移向工具栏，中途滑出气泡：工具栏还在，点得到；停在外面过一会儿才收
  await bRow.locator('.msg-body').hover()
  const bTools = bRow.getByRole('toolbar', { name: '消息操作' })
  const toolsBox = (await bTools.boundingBox())!
  await a.mouse.move(toolsBox.x + toolsBox.width - 15, toolsBox.y + toolsBox.height + 12)
  await a.waitForTimeout(150)
  await expect(bTools).toHaveCSS('opacity', '1', { timeout: 100 })
  await a.mouse.move(toolsBox.x + toolsBox.width - 15, toolsBox.y + toolsBox.height / 2)
  await a.waitForTimeout(700)
  await expect(bTools).toBeVisible()
  await a.mouse.move(blankX, bubbleBox.y + bubbleBox.height / 2)
  await expect(bTools).toHaveCount(0)

  // 1. 甲移到乙的消息上点 👍，乙看到 👍 1
  const { toolbar } = await hoverMessage(a, bText)
  await shot(a, '1-toolbar-others')
  await toolbar.getByRole('button', { name: '👍' }).click()
  const tagOnB = b.locator('.msg', { hasText: bText }).locator('.reaction')
  await expect(tagOnB).toContainText('👍')
  await expect(tagOnB).toContainText('1')
  await expect(a.locator('.msg', { hasText: bText }).locator('.reaction')).toHaveAttribute('aria-pressed', 'true')
  // 点过一下、鼠标移开以后，这条消息的工具栏要收起来（不能因为留着焦点一直挂着；没在用的消息不带工具栏）
  await a.mouse.move(700, 120)
  await expect(a.locator('.msg', { hasText: bText }).getByRole('toolbar', { name: '消息操作' })).toHaveCount(0)
  await hoverMessage(a, mineText)
  await shot(a, '2-toolbar-mine')

  // 放过的表情排到最左边（像 WhatsApp）：点乙那条的最右边一格，再看甲自己那条的工具栏，它在第一格
  const { toolbar: again } = await hoverMessage(a, bText)
  const last = again.locator('.msg-tool-emoji').last()
  const used = (await last.getAttribute('aria-label'))!
  await last.click()
  await a.mouse.move(700, 120)
  const { toolbar: next } = await hoverMessage(a, mineText)
  await expect(next.locator('.msg-tool-emoji').first()).toHaveAttribute('aria-label', used)

  // 窗口拉窄、版式和手机一样时，鼠标还是移上去出工具栏、右键出菜单
  await a.setViewportSize({ width: 700, height: 800 })
  await hoverMessage(a, bText)
  await a.locator('.msg', { hasText: bText }).locator('.msg-body').click({ button: 'right' })
  await expect(a.getByRole('menu', { name: '消息操作' }).getByRole('menuitem', { name: '回复' })).toBeVisible()
  await shot(a, '6-narrow-right-click')
  await a.keyboard.press('Escape')
  await a.setViewportSize({ width: 1280, height: 800 })

  // 很长的消息：气泡撑满最大宽度，工具栏也不能伸出聊天列
  const longText = `长消息${stamp} ${'这是一条很长的消息用来撑满气泡的最大宽度，'.repeat(12)}`
  await send(b, nameA, longText)
  const { toolbar: longTools } = await hoverMessage(a, `长消息${stamp}`)
  await expect(longTools).toHaveCSS('opacity', '1')
  const box = await longTools.boundingBox()
  const column = await a.locator('.msg-column').boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(column!.x)
  expect(box!.x + box!.width).toBeLessThanOrEqual(column!.x + column!.width + 1)
  await shot(a, '5-toolbar-long')

  // 2. 甲把乙的消息转发到和丙的私聊，丙看到「转发自 乙」
  await startChatThroughUi(a, [userC.email])
  await expect(a).toHaveURL(/\/chat\/c\//)
  await a.locator('.convo-item', { hasText: nameB }).click()
  const menu = await openMore(a, bText)
  await shot(a, '3-more-menu')
  await expect(menu.getByRole('menuitem')).toHaveText(['回复', '复制', '转发', '多选', '置顶到聊天顶部', '标为未读', '删除'])
  await menu.getByRole('menuitem', { name: '转发' }).click()
  const forward = a.getByRole('dialog', { name: '转发到…' })
  await forward.getByLabel('搜索聊天或频道').fill(nameC)
  await forward.getByRole('button', { name: new RegExp(nameC) }).click()
  await forward.getByRole('button', { name: '转发（1）' }).click()
  await expect(forward).toBeHidden()
  await expect(a.getByRole('status').filter({ hasText: '已转发到 1 个会话' })).toBeVisible()
  await c.locator('.convo-item', { hasText: nameA }).click()
  const forwarded = c.locator('.msg', { hasText: bText })
  await expect(forwarded).toBeVisible({ timeout: 15_000 })
  await expect(forwarded).toContainText(`转发自 ${nameB}`)

  // 3. 甲置顶乙的消息，乙看到横幅，点横幅跳到那条消息
  const menu2 = await openMore(a, bText)
  await menu2.getByRole('menuitem', { name: '置顶到聊天顶部' }).click()
  const bannerA = a.getByRole('region', { name: '置顶消息' })
  await expect(bannerA).toContainText(bText)
  await shot(a, '4-pinned-banner')
  const banner = b.getByRole('region', { name: '置顶消息' })
  // 📌 是表情图片（所有设备一样），文字里看不到，单独看图片
  await expect(banner).toContainText(`${nameB}：${bText}`, { timeout: 15_000 })
  await expect(banner.getByRole('img', { name: '📌' }).first()).toBeVisible()
  // 甲再置顶自己的那条：横幅先显示最新的（第 1/2 条）
  const menuPin2 = await openMore(a, mineText)
  await menuPin2.getByRole('menuitem', { name: '置顶到聊天顶部' }).click()
  await expect(banner).toContainText('置顶 1/2', { timeout: 15_000 })
  await expect(banner).toContainText(mineText)
  // 跳过去后地址里的 ?m= 会马上被清掉、闪一下的样式 1.6 秒后也没了，所以先装个观察器记下闪过的消息，免得断言赶不上
  await b.evaluate(() => {
    const w = window as unknown as { __flashed?: string[] }
    w.__flashed = []
    new MutationObserver(() => {
      const el = document.querySelector('.msg.is-flash')
      if (el) w.__flashed!.push(el.textContent ?? '')
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] })
  })
  const flashed = () => b.evaluate(() => ((window as unknown as { __flashed?: string[] }).__flashed ?? []).join('\n'))
  // 像 Telegram：点一下跳到最新的那条，横幅换成下一条（第 2/2 条），再点跳到它
  // 跳到哪条，横幅就显示哪条；再点一下换到下一条
  await banner.getByRole('button').first().click()
  await expect.poll(flashed).toContain(mineText)
  await expect(banner).toContainText('置顶 1/2')
  await expect(banner).toContainText(mineText)
  await banner.getByRole('button').first().click()
  await expect.poll(flashed).toContain(bText)
  await expect(banner).toContainText('置顶 2/2')
  await expect(banner).toContainText(bText)
  // 置顶了的消息，菜单里变成「取消置顶」
  const menu3 = await openMore(a, bText)
  await expect(menu3.getByRole('menuitem', { name: '取消置顶' })).toBeVisible()
  await a.keyboard.press('Escape')

  // 4. 乙把甲的消息标为未读，左栏的这个聊天出现未读
  const item = b.locator('.convo-item', { hasText: nameA })
  await expect(item).not.toHaveClass(/is-unread/)
  const menu4 = await openMore(b, mineText)
  await menu4.getByRole('menuitem', { name: '标为未读' }).click()
  await expect(b.getByRole('status').filter({ hasText: '已标为未读' })).toBeVisible()
  await expect(item).toHaveClass(/is-unread/)
  await expect(item).toContainText('条未读')
})
