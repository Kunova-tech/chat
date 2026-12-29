import { expect, test, type Page } from '@playwright/test'
import { adminCreatesTeam, api, newDevice, newEmployee, orderSaved, signInThroughUi } from './helpers'

// 列表里各项高矮不一（带着子话题的工作组、带着话题的频道是一大块）：拖着的那一项和让开的项都不能被拉高、压扁

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

test('rows keep their size while dragged past taller ones', async ({ browser, request }) => {
  const stamp = Date.now()
  const boss = await newEmployee(request, `拖拽 ${stamp}`)
  const teamId = await adminCreatesTeam(`拖拽组 ${stamp}`, [boss.id], [boss.id])
  const { page } = await newDevice(browser)
  await signInThroughUi(page, boss.email, boss.password)
  const make = (path: string, body: object) => api<{ id: string }>(page, 'POST', path, { memberIds: [], ...body })
  const top = (name: string) => make(`/api/teams/${teamId}/channels`, { name, isPrivate: true })
  const under = (id: string, name: string) => api<{ id: string }>(page, 'POST', `/api/conversations/${id}/topics`, { name })
  const family = await top('爷爷')
  await top('邻居')
  const dad = await make(`/api/conversations/${family.id}/workgroups`, { name: '爸爸' })
  await under(dad.id, '儿子')
  await under(dad.id, '女儿')
  await under(family.id, '妈妈')
  await page.goto(`/t/${teamId}/c/${family.id}`)

  const rows = page.locator('.team-channels')
  const link = (name: string) => rows.getByRole('link', { name: new RegExp(`^${name}`) })
  /** 拖着的和让开的都是原样大小 */
  const undistorted = async () => {
    const scales = await rows.locator('li').evaluateAll((all) =>
      all.map((li) => {
        const m = new DOMMatrix(getComputedStyle(li).transform)
        return [m.a, m.d].map((n) => Math.round(n * 100) / 100)
      }),
    )
    for (const [x, y] of scales) {
      expect([x, y]).toEqual([1, 1])
    }
  }
  const drag = async (from: string, to: string, edge: 'above' | 'below', name: string) => {
    const a = (await link(from).boundingBox())!
    const b = (await link(to).boundingBox())!
    const x = a.x + 90
    const y = a.y + a.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + (b.y > a.y ? 8 : -8), { steps: 3 })
    await page.mouse.move(x, edge === 'above' ? b.y + 3 : b.y + b.height - 3, { steps: 15 })
    await page.waitForTimeout(250)
    await shot(page, name)
    await undistorted()
    await orderSaved(page, () => page.mouse.up())
    await page.waitForTimeout(250)
  }
  const order = async (...names: string[]) => {
    const ys: number[] = []
    for (const name of names) ys.push((await link(name).boundingBox())!.y)
    expect(ys).toEqual([...ys].sort((p, q) => p - q))
  }

  // 一行的话题拖过带两个子话题的工作组，再拖回来；工作组整块拖过一行的话题
  await order('妈妈', '爸爸', '女儿', '儿子')
  await drag('妈妈', '儿子', 'below', 'd1-topic-down')
  await order('爸爸', '女儿', '儿子', '妈妈')
  await drag('妈妈', '爸爸', 'above', 'd2-topic-up')
  await order('妈妈', '爸爸', '女儿', '儿子')
  await drag('爸爸', '妈妈', 'above', 'd3-group-up')
  await order('爸爸', '女儿', '儿子', '妈妈')
  // 子话题在自己那一组里换位置
  await drag('儿子', '女儿', 'above', 'd4-subtopic-up')
  await order('爸爸', '儿子', '女儿', '妈妈')
  // 没有话题的频道拖过有话题的频道。谁在上面看系统怎么排中文名（Windows 和 Linux 不一样）：
  // 往下拖要过了整块的一半才换位，所以拖到那一块的最后一行（妈妈）
  const neighbourBelow = (await link('邻居').boundingBox())!.y > (await link('爷爷').boundingBox())!.y
  await (neighbourBelow ? drag('邻居', '爷爷', 'above', 'd5-channel') : drag('邻居', '妈妈', 'below', 'd5-channel'))

  // 手机：长按拿起话题，拖过工作组那一大块
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'zh-CN' })
  const p = await phone.newPage()
  await signInThroughUi(p, boss.email, boss.password)
  await p.goto(`/teams?open=${teamId}`)
  const row = (name: string) => p.locator('.team-channels').getByRole('link', { name: new RegExp(`^${name}`) })
  const from = (await row('妈妈').boundingBox())!
  const to = (await row('爸爸').boundingBox())!
  const cdp = await phone.newCDPSession(p)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: from.x + 90, y }] })
  const start = from.y + from.height / 2
  await touch('touchStart', start)
  await p.waitForTimeout(450)
  for (let i = 1; i <= 15; i++) await touch('touchMove', start + ((to.y + 3 - start) * i) / 15)
  await p.waitForTimeout(250)
  await shot(p, 'd6-phone')
  expect(Math.round((await row('妈妈').boundingBox())!.height)).toBe(Math.round(from.height))
  await orderSaved(p, () => touch('touchEnd'))
  await expect.poll(async () => (await row('妈妈').boundingBox())!.y < (await row('爸爸').boundingBox())!.y).toBe(true)
})
