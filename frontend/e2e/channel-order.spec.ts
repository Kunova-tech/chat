import { expect, test, type Locator, type Page } from '@playwright/test'
import { adminCreatesTeam, apiDevice, newDevice, newEmployee, orderSaved, signInThroughUi } from './helpers'

// 团队的「频道」也能拖着排顺序：每个人排自己的，刷新还在，「按名字排」回到默认顺序

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

/** 用鼠标分步拖到目标的上边（先动超过 5px 才会启动拖动；目标在拿起以后再量） */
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

test('channels can be reordered by dragging, only for me; reload keeps it, Sort by name goes back', async ({ browser, request }) => {
  const stamp = Date.now()
  const leader = await newEmployee(request, `排频道 ${stamp}`)
  const member = await newEmployee(request, `看频道 ${stamp}`)
  const teamName = `排序组 ${stamp}`
  const teamId = await adminCreatesTeam(teamName, [leader.id, member.id], [leader.id])

  // 负责人建两个频道：默认顺序是「综合」在前，然后 a-dev、b-design
  const api = await apiDevice()
  await api.login(leader.email, leader.password)
  for (const name of ['b-design', 'a-dev']) await api.post(`/api/teams/${teamId}/channels`, { name })
  await api.dispose()

  const { context, page } = await newDevice(browser)
  await signInThroughUi(page, leader.email, leader.password)
  await page.goto(`/t/${teamId}`)

  const list = page.getByRole('region', { name: '频道' }).getByRole('listitem')
  const item = (name: string) => list.filter({ hasText: name })
  // 电脑上「频道按名字排」在团队名右边的 ⋯ 菜单里：打开看有没有，再关掉
  const sortItem = page.getByRole('menuitem', { name: '频道按名字排' })
  const teamMore = page.getByRole('button', { name: `「${teamName}」的更多操作` })
  const hasSortItem = async (expected: boolean) => {
    await teamMore.click()
    await expect(sortItem).toHaveCount(expected ? 1 : 0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  await expect(list).toHaveText([/综合/, /a-dev/, /b-design/])
  await hasSortItem(false)

  // 把最下面的 b-design 拖到最上面：拿着的时候上面两个往下让开
  await dragAbove(page, item('b-design'), item('综合'), async () => {
    await expect(item('综合')).toHaveCSS('transform', /^matrix\(1, 0, 0, 1, 0, \d+(\.\d+)?\)$/)
    await page.waitForTimeout(200)
    await shot(page, 'channels-dragging')
  })
  await expect(list).toHaveText([/b-design/, /综合/, /a-dev/])
  await hasSortItem(true)
  await shot(page, 'channels-manual')

  await page.reload()
  await expect(list).toHaveText([/b-design/, /综合/, /a-dev/])

  // 别人看到的还是默认顺序
  const other = await newDevice(browser)
  await signInThroughUi(other.page, member.email, member.password)
  await other.page.goto(`/t/${teamId}`)
  await expect(other.page.getByRole('region', { name: '频道' }).getByRole('listitem').first()).toHaveText(/综合/)
  await other.context.close()

  // 按名字排：回到默认顺序，菜单里这一项不见了，刷新也一样
  await teamMore.click()
  await orderSaved(page, () => sortItem.click())
  await expect(list).toHaveText([/综合/, /a-dev/, /b-design/])
  await hasSortItem(false)
  await page.reload()
  await expect(list).toHaveText([/综合/, /a-dev/, /b-design/])

  await context.close()
})

/** 手指长按 450ms 拿起，再分步拖到目标的上边（用 CDP 发真的触摸事件） */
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

test('on a phone, long-press and drag reorders channels on the Teams page; the ⋯ sheet sorts by name again', async ({
  browser,
  request,
}) => {
  const stamp = Date.now()
  const leader = await newEmployee(request, `触频道 ${stamp}`)
  const teamName = `触排组 ${stamp}`
  const teamId = await adminCreatesTeam(teamName, [leader.id], [leader.id])
  const api = await apiDevice()
  await api.login(leader.email, leader.password)
  for (const name of ['b-design', 'a-dev']) await api.post(`/api/teams/${teamId}/channels`, { name })
  await api.dispose()

  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, leader.email, leader.password)
  await page.goto(`/teams?open=${teamId}`)

  const list = page.getByRole('region', { name: teamName }).getByRole('region', { name: '频道' }).getByRole('listitem')
  const item = (name: string) => list.filter({ hasText: name })
  await expect(list).toHaveText([/综合/, /a-dev/, /b-design/])

  await touchDrag(page, item('b-design'), item('综合'))
  await expect(list).toHaveText([/b-design/, /综合/, /a-dev/])
  // 拖完不弹菜单，也没打开频道
  await page.waitForTimeout(300)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page).toHaveURL(/\/teams/)
  await shot(page, 'channels-phone')

  await page.reload()
  await expect(list).toHaveText([/b-design/, /综合/, /a-dev/])

  await page.getByRole('button', { name: `「${teamName}」的更多操作` }).click()
  await page.getByRole('button', { name: '频道按名字排' }).click()
  await expect(list).toHaveText([/综合/, /a-dev/, /b-design/])
  await context.close()
})
