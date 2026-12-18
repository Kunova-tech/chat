import { expect, test, type Page } from '@playwright/test'
import { api, apiDevice, newEmployee, signInThroughUi } from './helpers'

// 手机上长按拖动聊天（chat/phoneDrag.ts）：拖着的那份一直在手指下面，置顶的方块不会被挤到「最近」的标题上、互相不叠，
// 拖过去、拖回来都落对地方。2026-12 用户在 iPhone 和安卓上看到拖着的卡片离手指很远、方块被推到「最近」上面，之后重做的

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

async function chatWith(person: { email: string; password: string }, meId: string) {
  const device = await apiDevice()
  await device.login(person.email, person.password)
  const chat = await device.post<{ id: string }>('/api/chats', { userIds: [meId] })
  await device.post(`/api/conversations/${chat.id}/messages`, { clientMsgId: crypto.randomUUID(), body: '在吗' })
  await device.dispose()
  return chat.id
}

interface Frame {
  finger: { x: number; y: number } | null
  ghost: { left: number; top: number; right: number; bottom: number; width: number } | null
  slot: boolean
  settling: boolean
}

test('on a phone, the dragged chat stays under the finger, pinned tiles never cover Recent, and it lands in the gap', async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const me = await newEmployee(request, `拖量 ${stamp}`)
  const names = ['一', '二', '三', '四', '五', '六', '七'].map((n) => `拖${n} ${stamp}`)
  const people = await Promise.all(names.map((n) => newEmployee(request, n)))
  const ids: string[] = []
  for (const p of people) ids.push(await chatWith(p, me.id))

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  // 前五个置顶：一行四个，第五个在第二行
  for (const id of ids.slice(0, 5)) await api(page, 'PUT', `/api/conversations/${id}/pin`, { pinned: true })
  await page.goto('/chat')

  const pinnedList = page.getByRole('region', { name: '已置顶' }).getByRole('listitem')
  const recentList = page.getByRole('region', { name: '最近' }).getByRole('listitem').filter({ hasNotText: '我的笔记' })
  await expect(pinnedList).toHaveCount(5)
  await expect(recentList.filter({ hasText: names[6] })).toBeVisible()
  const pinnedOrder = await pinnedList.allInnerTexts()

  // 每一帧记下手指、浮着的那份在哪
  await page.evaluate(() => {
    const w = window as unknown as { frames_: unknown[]; finger_: { x: number; y: number } | null }
    w.frames_ = []
    w.finger_ = null
    const tick = () => {
      const g = document.querySelector('.drag-ghost')
      const r = g?.getBoundingClientRect()
      w.frames_.push({
        finger: w.finger_,
        ghost: r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width } : null,
        slot: !!document.querySelector('[data-drag-slot]'),
        settling: !!g?.classList.contains('is-settling'),
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  const cdp = await context.newCDPSession(page)
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => {
    if (at) await page.evaluate((f) => ((window as unknown as { finger_: unknown }).finger_ = f), at)
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
  }
  const glide = async (from: { x: number; y: number }, to: { x: number; y: number }, steps = 20) => {
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps })
      await page.waitForTimeout(16)
    }
  }
  /** 拖着停一会儿时：置顶的方块互相不叠，也不压在「最近」的标题上 */
  const layoutIsClean = async () =>
    page.evaluate(() => {
      const pinned = document.querySelector('[data-drag-list="pinned"]')
      const heading = [...document.querySelectorAll('.convo-section-head')].find((h) => h.textContent?.includes('最近'))
      const tiles = pinned ? [...pinned.children].filter((li) => (li as HTMLElement).style.display !== 'none').map((li) => li.getBoundingClientRect()) : []
      const overlaps = tiles.some((a, i) =>
        tiles.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1),
      )
      const lowest = Math.max(...tiles.map((t) => t.bottom))
      return { overlaps, coversHeading: !!heading && lowest > heading.getBoundingClientRect().top + 1, tiles: tiles.length }
    })

  // 1. 把「最近」里的七拖进置顶的第一行，放在二和三中间
  const seven = (await recentList.filter({ hasText: names[6] }).boundingBox())!
  const start = { x: seven.x + seven.width / 2, y: seven.y + seven.height / 2 }
  await touch('touchStart', start)
  await page.waitForTimeout(450)
  await expect(page.locator('.drag-ghost')).toBeVisible()
  const two = (await pinnedList.nth(1).boundingBox())!
  const three = (await pinnedList.nth(2).boundingBox())!
  const between = { x: (two.x + two.width + three.x) / 2 + 2, y: two.y + two.height / 2 }
  await glide(start, between, 30)
  await page.waitForTimeout(300)
  // 浮着的那份在置顶上方变成方块（和别的方块一样宽）
  const ghostBox = (await page.locator('.drag-ghost').boundingBox())!
  expect(Math.abs(ghostBox.width / 1.03 - two.width)).toBeLessThan(3)
  // 空位在二和三中间：原来一行四个变成五个，挤到第二行去，第二行在「最近」的标题上面
  expect(await layoutIsClean()).toEqual({ overlaps: false, coversHeading: false, tiles: 6 })
  await shot(page, 'phone-drag-into-pinned')

  // 2. 拖着在页面上来回晃一圈（中间有列表变高），浮着的那份一直在手指下面
  await glide(between, { x: 60, y: start.y }, 20)
  await page.waitForTimeout(250)
  expect(await layoutIsClean()).toEqual({ overlaps: false, coversHeading: false, tiles: 5 })
  await glide({ x: 60, y: start.y }, between, 20)
  await page.waitForTimeout(250)
  await touch('touchEnd')

  const frames = await page.evaluate(() => (window as unknown as { frames_: Frame[] }).frames_)
  const dragging = frames.filter((f) => f.ghost && f.finger)
  expect(dragging.length).toBeGreaterThan(30)
  // 手指一直在浮着的那份上面（每一帧，允许 1px 误差）；松手后它滑进空位那几帧不算
  const lifted = dragging.filter((f) => f.slot && !f.settling)
  const off = lifted.filter((f) => {
    const { x, y } = f.finger!
    const g = f.ghost!
    return x < g.left - 1 || x > g.right + 1 || y < g.top - 1 || y > g.bottom + 1
  })
  expect(off, `手指不在浮着的那份上的帧：${JSON.stringify(off.slice(0, 3))}`).toEqual([])

  // 3. 落在了二和三中间
  const expected = [pinnedOrder[0], pinnedOrder[1], names[6], pinnedOrder[2], pinnedOrder[3], pinnedOrder[4]]
  await expect(pinnedList).toHaveText(expected.map((t) => new RegExp(t.split('\n').find((l) => l.includes(String(stamp)))!.trim())))
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.drag-ghost')).toHaveCount(0)
  await shot(page, 'phone-drag-dropped')

  // 4. 刷新后还在：真的存到了服务器
  await page.reload()
  await expect(pinnedList).toHaveCount(6)
  await expect(pinnedList.nth(2)).toContainText(names[6])
  await context.close()
})
