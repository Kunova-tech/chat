import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { adminCreatesTeam, api, apiDevice, newDevice, newEmployee, pickFromMoreMenu, signInThroughUi } from './helpers'

// 长名字（真名最长 80 字）：在手机（375×812）和桌面版最小窗口（720×480）下把聊天的各个页面打开一遍，量一量：
// 页面没有被名字撑出横向滚动条；发送、铃铛、成员这些按钮没被名字挤走或盖住；一行放不下的名字真的显示了省略号。
// 截图放在 test-results/long-names/<视口>-<页面>.png，给人看。

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 720, height: 480 },
]

/** 真名最长 80 字（后端 ApplyRequest 的 @Size(max = 80)） */
const MAX_NAME = 80
const CHINESE_DIGITS = '〇一二三四五六七八九'
const LETTERS = 'abcdefghij'

/** 三个人的名字：带上时间戳保证每次跑都不一样，长度都不超过 80 */
function longNames(stamp: number) {
  const tail = String(stamp).slice(-7)
  // A：马来名字那样的长串，有空格，截到 80 字（含时间戳）
  const malay = 'HONG MING SOON BIN ABDUL RAHMAN BIN ISMAIL AL-HAFIZ WONG KAR WAI LEE CHONG WEI TAN'
  const nameA = `${malay.slice(0, MAX_NAME - tail.length - 1).trimEnd()} ${tail}`
  // B：20 个汉字（14 个 + 时间戳后 6 位换成汉字数字）
  const nameB = `欧阳慕容司马上官诸葛东方皇甫${[...tail.slice(-6)].map((d) => CHINESE_DIGITS[Number(d)]).join('')}`
  // C：80 个字母连在一起，没有空格（时间戳的数字换成字母）
  const stampLetters = [...tail].map((d) => LETTERS[Number(d)]).join('')
  const nameC = `${'Wolfeschlegelsteinhausenbergerdorff'.repeat(3).slice(0, MAX_NAME - stampLetters.length)}${stampLetters}`
  return { nameA, nameB, nameC }
}

/** 页面整体有没有横向滚动条，以及有没有哪个能横向滚动的区域被撑宽了（返回被撑宽的元素，空数组才对） */
async function expectNoHorizontalOverflow(page: Page, where: string) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(fits, `${where}：页面被撑出横向滚动条`).toBe(true)
  const scrollers = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => {
        const s = getComputedStyle(el)
        return (s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1
      })
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`),
  )
  expect(scrollers, `${where}：这些区域能横向滚动`).toEqual([])
}

/** 按钮完整在窗口里，而且它中心点最上面的就是它自己（或它里面的图标），没被名字盖住 */
async function expectOnTop(button: Locator, where: string) {
  await expect(button, `${where}：按钮不见了`).toBeVisible()
  const result = await button.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return {
      inside: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
      onTop: !!hit && (hit === el || el.contains(hit)),
      hit: hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'null',
    }
  })
  expect(result.inside, `${where}：按钮跑到窗口外面`).toBe(true)
  expect(result.onTop, `${where}：按钮中心点上是 ${result.hit}`).toBe(true)
}

/** 这些元素里至少有一个真的被裁成了省略号（一行的 text-overflow: ellipsis，或者两行的 line-clamp） */
async function expectSomeClipped(names: Locator, where: string) {
  await expect(names.first()).toBeVisible()
  // 名字是陆续到的（小群的名字等成员资料来了才拼全）：多看几次，别量到还没拼好的那一下
  const clipped = () => names.evaluateAll((els) =>
    // 名字可能是点得开资料的按钮（省略号在里面那一层），所以连里面的元素一起看
    els.some((root) =>
      [root, ...Array.from(root.querySelectorAll('*'))].some((el) => {
        const s = getComputedStyle(el)
        // 一行的：text-overflow 省略号，横着放不下；聊天的名字先换到第二行，两行还放不下用 line-clamp 出省略号，竖着放不下
        const oneLine = s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth
        const clamped = s.webkitLineClamp !== 'none' && s.webkitLineClamp !== '' && el.scrollHeight > el.clientHeight + 1
        return oneLine || clamped
      }),
    ),
  )
  await expect.poll(clipped, { message: `${where}：名字没有显示省略号` }).toBe(true)
}

/** 聊天的名字：不横着超出框，最多两行高（再长由 line-clamp 截成省略号） */
async function expectAtMostTwoLines(names: Locator, where: string) {
  await expect(names.first()).toBeVisible()
  const bad = await names.evaluateAll((els) =>
    els
      .filter((el) => {
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20
        return el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().height > lineHeight * 2 + 2
      })
      .map((el) => el.textContent ?? ''),
  )
  expect(bad, `${where}：这些名字超出了框或者超过两行`).toEqual([])
}

/** 跑马灯的名字只占一行，不把顶栏撑高 */
async function expectOneLine(name: Locator, where: string) {
  const height = await name.evaluate((el) => el.getBoundingClientRect().height)
  expect(height, `${where}：名字不止一行`).toBeLessThan(32)
}

test('long names fit on narrow screens', async ({ browser, request }) => {
  test.setTimeout(240_000)
  const stamp = Date.now()
  const { nameA, nameB, nameC } = longNames(stamp)
  for (const name of [nameA, nameB, nameC]) expect([...name].length).toBeLessThanOrEqual(MAX_NAME)
  expect([...nameB].length).toBe(20)
  expect(nameC).toMatch(/^[A-Za-z]{80}$/)
  const word = `长名字${stamp}`

  const userA = await newEmployee(request, nameA)
  const userB = await newEmployee(request, nameB)
  const userC = await newEmployee(request, nameC)

  // 管理员建团队：A 是负责人，B 和 C 是成员。A 在浏览器里；B 和 C 用接口登录（另外两台设备）
  const teamId = await adminCreatesTeam(`长名字团队 ${stamp}`, [userA.id, userB.id, userC.id], [userA.id])
  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const devices: Awaited<ReturnType<typeof apiDevice>>[] = []
  for (const user of [userB, userC]) {
    const device = await apiDevice()
    await device.login(user.email, user.password)
    devices.push(device)
  }
  const [b, c] = devices
  const idB = userB.id
  const idC = userC.id
  const send = <T>(device: typeof b, conversationId: string, body: string, replyToId?: string) =>
    device.post<T>(`/api/conversations/${conversationId}/messages`, { clientMsgId: randomUUID(), body, replyToId })

  // 频道里三个人都说一句，A 引用回复 C（引用里也有长名字）
  const conversations = await api<{ id: string; isDefault: boolean }[]>(a.page, 'GET', `/api/teams/${teamId}/conversations`)
  const channel = conversations.find((x) => x.isDefault)!
  await send(b, channel.id, `大家好 ${word}`)
  const fromC = await send<{ id: string }>(c, channel.id, `hello everyone ${word}`)
  await api(a.page, 'POST', `/api/conversations/${channel.id}/messages`, {
    clientMsgId: randomUUID(),
    body: `收到 ${word}`,
    replyToId: fromC.id,
  })
  // A 和 B 的私聊，A 和 C 的私聊（介绍那句话里有 C 没有空格的全名），A + B + C 的小群
  const dm = await api<{ id: string }>(a.page, 'POST', '/api/chats', { userIds: [idB] })
  await send(b, dm.id, `私聊 ${word}`)
  const dmC = await api<{ id: string }>(a.page, 'POST', '/api/chats', { userIds: [idC] })
  await send(c, dmC.id, `和 C 私聊 ${word}`)
  const group = await api<{ id: string }>(a.page, 'POST', '/api/chats', { userIds: [idB, idC] })
  await send(c, group.id, `小群 ${word}`)
  await send(b, group.id, `小群也收到 ${word}`)

  // C 也在浏览器里登录，看自己（没有空格的名字）的个人资料
  const cPage = await newDevice(browser)
  await signInThroughUi(cPage.page, userC.email, userC.password)

  const page = a.page
  const base = `/t/${teamId}`
  for (const viewport of VIEWPORTS) {
    const size = `${viewport.width}x${viewport.height}`
    await page.setViewportSize(viewport)
    await cPage.page.setViewportSize(viewport)
    const shot = (p: Page, name: string) => p.screenshot({ path: `test-results/long-names/${size}-${name}.png` })
    // 浏览器里这两个宽度都是手机外框：成员在团队行的 ⋯ 里
    const teamActions = page.getByRole('button', { name: `「长名字团队 ${stamp}」的更多操作` })

    // 聊天列表（窄窗口下 /chat 就是列表）：小群的名字是几个长名字拼起来。聊天的名字放不下先换到第二行，
    // 两行还放不下才出省略号，所以宽一点的窗口里可能刚好两行放得下：只要求不超出、最多两行
    await page.goto('/chat')
    // 三个聊天，另外还有「我的笔记」那一行
    await expect(page.locator('.chat-home-mobile .convo-item').filter({ hasNotText: '我的笔记' })).toHaveCount(3)
    await expectNoHorizontalOverflow(page, `${size} 聊天列表`)
    await expectAtMostTwoLines(page.locator('.chat-home-mobile .convo-name'), `${size} 聊天列表`)
    await expectOnTop(page.getByRole('button', { name: '新聊天' }).first(), `${size} 聊天列表的新聊天按钮`)
    await shot(page, 'list')

    // 团队首页（手机外框里去「团队」页并选中这个团队）：只有频道，⋯ 按钮没被挤走
    await page.goto(base)
    await expect(page).toHaveURL(new RegExp(`/teams\\?open=${teamId}$`))
    await expect(page.locator('.team-channels .convo-item')).toHaveCount(1)
    await expectNoHorizontalOverflow(page, `${size} 频道列表`)
    await expectOnTop(teamActions, `${size} 团队的更多操作按钮`)
    await shot(page, 'channels')

    // 频道：发送人一行省略号，文字本身还是全名
    await page.goto(`${base}/c/${channel.id}`)
    await expect(page.getByRole('heading', { name: '综合', level: 1 })).toBeVisible()
    const authors = page.locator('.msg-scroll .msg-author')
    await expect(authors.filter({ hasText: nameC })).toHaveCount(1)
    await expect(authors.filter({ hasText: nameC })).toHaveAttribute('title', nameC)
    await expect(page.locator('.msg-scroll .quote-author')).toContainText(nameC)
    await expectNoHorizontalOverflow(page, `${size} 频道`)
    // 720 宽时 80 个字母的名字刚好放得下（约 560px），不一定有省略号；375 宽一定放不下
    if (viewport.width < 500) await expectSomeClipped(authors, `${size} 频道的发送人`)
    // 没打字时右下角是录音按钮（像 Telegram），打了字才换成发送：看的是同一个位置
    await expectOnTop(page.locator('.composer-send'), `${size} 频道的发送（没打字时是录音）按钮`)
    await expectOnTop(page.locator('.convo-actions').getByRole('button', { name: '更多操作' }), `${size} 频道的 ⋯ 按钮`)
    await shot(page, 'channel')

    // 私聊：头部是 B 的名字（20 个汉字）
    await page.goto(`/chat/c/${dm.id}`)
    await expect(page.locator('.convo-title')).toHaveText(nameB)
    await expect(page.locator('.msg-scroll').getByText(`私聊 ${word}`)).toBeVisible()
    await expectNoHorizontalOverflow(page, `${size} 私聊`)
    await expectOnTop(page.locator('.composer-send'), `${size} 私聊的发送（没打字时是录音）按钮`)
    await expectOnTop(page.locator('.convo-actions').getByRole('button', { name: '更多操作' }), `${size} 私聊的 ⋯ 按钮`)
    await shot(page, 'dm')

    // 和 C 的私聊：顶上的介绍「这是你和 … 的私聊」里是 80 个字母连在一起的名字，也要断开，消息区不能横向滚动
    await page.goto(`/chat/c/${dmC.id}`)
    await expect(page.locator('.convo-title')).toHaveText(nameC)
    await expect(page.locator('.convo-intro-text')).toContainText(nameC)
    await expectNoHorizontalOverflow(page, `${size} 和 C 的私聊`)
    await shot(page, 'dm-nospace')

    // 小群：头部是 B 和 C 的名字拼起来，放不下时像跑马灯一样滑，⋯ 按钮不被挤走
    await page.goto(`/chat/c/${group.id}`)
    const title = page.locator('.convo-title')
    await expect(title).toContainText(nameB)
    await expect(title).toContainText(nameC)
    await expect(page.locator('.msg-scroll').getByText(`小群 ${word}`)).toBeVisible()
    await expectNoHorizontalOverflow(page, `${size} 小群`)
    await expect(title.locator('.marquee-name.is-running'), `${size} 小群的头部：名字没有滑`).toHaveCount(1)
    await expectOneLine(title, `${size} 小群的头部`)
    // 时间不在这一行了，720 宽时 80 个字母的名字放得下
    if (viewport.width < 500) await expectSomeClipped(page.locator('.msg-scroll .msg-author'), `${size} 小群的发送人`)
    await expectOnTop(page.locator('.composer-send'), `${size} 小群的发送（没打字时是录音）按钮`)
    await expectOnTop(page.locator('.convo-actions').getByRole('button', { name: '更多操作' }), `${size} 小群的 ⋯ 按钮`)
    await shot(page, 'group')

    // 退出小群的弹窗：标题里是小群的名字（带 C 没有空格的名字），弹窗不能横向滚动；看完点取消，不真的退出
    await pickFromMoreMenu(page, '退出')
    const leaveDialog = page.getByRole('dialog')
    await expect(leaveDialog.getByRole('heading')).toContainText(nameC)
    await expectNoHorizontalOverflow(page, `${size} 退出小群的弹窗`)
    await shot(page, 'leave-dialog')
    await leaveDialog.getByRole('button', { name: '取消' }).click()
    await expect(leaveDialog).toHaveCount(0)

    // 成员页：名字完整显示、换行，没有空格的长串也要断开
    await page.goto(`${base}/members`)
    for (const name of [nameA, nameB, nameC]) await expect(page.locator('.row-person .name-wrap', { hasText: name })).toBeVisible()
    await expectNoHorizontalOverflow(page, `${size} 成员页`)
    await expectOnTop(page.getByRole('link', { name: '返回' }), `${size} 成员页的返回按钮`)
    await shot(page, 'members')

    // 成员页，不是团队管理员看到的样子（C）：角色是「管理员」「成员」标签，不能被长名字挤成一字一行、撑出胶囊
    await cPage.page.goto(`${base}/members`)
    const badges = cPage.page.locator('.members-rows .badge')
    // 建团队的管理员也在团队里（是负责人），所以是 4 个：A、B、C 加管理员
    await expect(badges).toHaveCount(4)
    await expectNoHorizontalOverflow(cPage.page, `${size} 成员页（普通成员）`)
    const squeezed = await badges.evaluateAll((els) =>
      els.filter((el) => el.scrollHeight > el.clientHeight + 1).map((el) => el.textContent),
    )
    expect(squeezed, `${size} 成员页（普通成员）：这些角色标签被挤成了几行`).toEqual([])
    await shot(cPage.page, 'members-member')

    // 搜索结果：发送人一行省略号
    await page.goto(`/search?q=${encodeURIComponent(word)}`)
    await expect(page.locator('.search-result-sender').filter({ hasText: nameC }).first()).toBeVisible()
    await expectNoHorizontalOverflow(page, `${size} 搜索结果`)
    // 720 宽时手机外框没有左边竖栏，80 字的名字放得下，不一定有省略号；375 宽一定放不下
    if (viewport.width < 500) await expectSomeClipped(page.locator('.search-result-sender'), `${size} 搜索结果的发送人`)
    await shot(page, 'search')

    // 个人资料：A（有空格的长名字）和 C（没有空格的长串）都完整显示
    await page.goto('/profile')
    await expect(page.locator('.profile-hero-name')).toHaveText(nameA)
    await expectNoHorizontalOverflow(page, `${size} 个人资料`)
    await shot(page, 'profile')
    await cPage.page.goto('/profile')
    await expect(cPage.page.locator('.profile-hero-name')).toHaveText(nameC)
    await expectNoHorizontalOverflow(cPage.page, `${size} 个人资料（没有空格的名字）`)
    await shot(cPage.page, 'profile-nospace')
  }

  for (const device of devices) await device.dispose()
  await a.context.close()
  await cPage.context.close()
})
