import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Me } from '../api/types'
import i18n from '../i18n'
import { longPressPoint } from './longPress'
import { renderAt } from '../test/render'

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
}

const people = [
  { id: 'u1', displayName: 'Ana' },
  { id: 'u2', displayName: '王芳' },
  { id: 'u3', displayName: '李娜' },
  { id: 'u4', displayName: '赵六' },
  { id: 'u5', displayName: '钱七' },
  { id: 'u6', displayName: '孙八' },
].map((p) => ({ ...p, email: `${p.id}@kunzz.example`, avatarUrl: null, active: true }))

const dm = (id: string, other: string, patch: Partial<Conversation> = {}): Conversation => ({
  id,
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', other],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

// 置顶：王芳(1) 李娜(2) 赵六(3)，但接口给的顺序是乱的；「最近」：钱七比孙八新
const chats = [
  dm('p3', 'u4', { pinned: true, pinPosition: 3 }),
  dm('p1', 'u2', { pinned: true, pinPosition: 1 }),
  dm('p2', 'u3', { pinned: true, pinPosition: 2 }),
  dm('r1', 'u6', { lastMessageAt: '2026-12-01T00:00:00Z' }),
  dm('r2', 'u5', { lastMessageAt: '2026-12-02T00:00:00Z' }),
]

/** seed：开始前改一下服务器上的状态（比如已经手动排过「最近」） */
function open(seed?: (server: Conversation[]) => void) {
  // 服务器上的状态：置顶之后再拉列表，要拿到新的
  const server = chats.map((c) => ({ ...c }))
  seed?.(server)
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats' && method === 'GET') return { status: 200, body: server }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
      const ids = u.searchParams.get('ids')!.split(',')
      return { status: 200, body: people.filter((p) => ids.includes(p.id)) }
    }
    if (/^\/api\/conversations\/[^/]+\/pin$/.test(url) && method === 'PUT') {
      const id = url.split('/')[3]
      // 学服务器：放在 afterId 后面（没有就是最上面）；取消置顶就没有位置
      const body = JSON.parse(init!.body as string) as { pinned: boolean; afterId?: string }
      const after = server.find((c) => c.id === body.afterId)?.pinPosition ?? null
      const pinPosition = !body.pinned ? null : after === null ? 0 : after + 0.5
      const saved = Object.assign(server.find((c) => c.id === id)!, { pinned: body.pinned, pinPosition })
      return { status: 200, body: saved }
    }
    if (url === '/api/chats/recent-order') {
      // 学服务器：整份顺序编成 1..n，别的清空；DELETE 全清
      const ids = method === 'PUT' ? (JSON.parse(init!.body as string) as { ids: string[] }).ids : []
      for (const c of server) {
        const i = ids.indexOf(c.id)
        Object.assign(c, i >= 0 ? { recentPosition: i + 1, pinned: false, pinPosition: null } : { recentPosition: null })
      }
      return { status: 204 }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
  return renderAt('/chat', handler)
}

const pinCalls = (fetchMock: ReturnType<typeof renderAt>['fetchMock']) =>
  fetchMock.mock.calls
    .filter(([url, init]) => /\/pin$/.test(String(url)) && (init as RequestInit | undefined)?.method === 'PUT')
    .map(([url, init]) => ({ id: String(url).split('/')[3], body: JSON.parse((init as RequestInit).body as string) }))

const names = () =>
  Array.from(document.querySelectorAll('.convo-list .convo-name')).map((n) => n.firstChild?.textContent ?? '')

/** 页面会自动打开第一个聊天并把焦点放进输入框；等它放完，免得把刚到菜单的焦点抢走 */
async function settled() {
  const box = await screen.findByPlaceholderText(/发消息给/)
  await waitFor(() => expect(box).toHaveFocus())
}

describe('pinned chats: order and menu', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows pinned by pinPosition and the rest by recent time', async () => {
    open()
    await screen.findByRole('link', { name: /王芳/ })
    expect(names()).toEqual(['王芳', '李娜', '赵六', '钱七', '孙八'])
  })

  it('context menu on a pinned item moves it up, first/last are disabled', async () => {
    const { fetchMock } = open()
    const second = await screen.findByRole('link', { name: /李娜/ })
    fireEvent.contextMenu(second, { clientX: 20, clientY: 20 })

    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '上移' })).toBeEnabled()
    expect(within(menu).getByRole('menuitem', { name: '下移' })).toBeEnabled()
    expect(within(menu).getByRole('menuitem', { name: '取消置顶' })).toBeEnabled()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '上移' }))

    await waitFor(() => expect(pinCalls(fetchMock)).toEqual([{ id: 'p2', body: { pinned: true } }]))
    await waitFor(() => expect(names().slice(0, 3)).toEqual(['李娜', '王芳', '赵六']))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('moving down sends the id of the one it goes after', async () => {
    const { fetchMock } = open()
    fireEvent.contextMenu(await screen.findByRole('link', { name: /王芳/ }), { clientX: 20, clientY: 20 })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '下移' }))

    await waitFor(() => expect(pinCalls(fetchMock)).toEqual([{ id: 'p1', body: { pinned: true, afterId: 'p2' } }]))
  })

  it('the first item cannot move up and the last cannot move down', async () => {
    open()
    fireEvent.contextMenu(await screen.findByRole('link', { name: /王芳/ }), { clientX: 20, clientY: 20 })
    expect(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '上移' })).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

    fireEvent.contextMenu(screen.getByRole('link', { name: /赵六/ }), { clientX: 20, clientY: 20 })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '下移' })).toBeDisabled()
    expect(within(menu).getByRole('menuitem', { name: '上移' })).toBeEnabled()
  })

  it('unpin from the menu', async () => {
    const { fetchMock } = open()
    fireEvent.contextMenu(await screen.findByRole('link', { name: /李娜/ }), { clientX: 20, clientY: 20 })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '取消置顶' }))

    await waitFor(() => expect(pinCalls(fetchMock)).toEqual([{ id: 'p2', body: { pinned: false } }]))
  })

  it('context menu on a recent item offers Pin, and moving it within Recent', async () => {
    const { fetchMock } = open()
    fireEvent.contextMenu(await screen.findByRole('link', { name: /钱七/ }), { clientX: 20, clientY: 20 })
    const menu = await screen.findByRole('menu')
    // 钱七是「最近」的第一个：不能上移
    expect(within(menu).getByRole('menuitem', { name: '上移' })).toBeDisabled()
    expect(within(menu).getByRole('menuitem', { name: '下移' })).toBeEnabled()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '置顶' }))

    await waitFor(() => expect(pinCalls(fetchMock)).toEqual([{ id: 'r2', body: { pinned: true } }]))
    await waitFor(() => expect(names()).toEqual(['钱七', '王芳', '李娜', '赵六', '孙八']))
  })

  it('moving a Recent item down saves the whole Recent order, and Sort by time goes back', async () => {
    const { fetchMock } = open()
    await screen.findByRole('link', { name: /钱七/ })
    expect(screen.queryByRole('button', { name: '按时间排' })).not.toBeInTheDocument()
    fireEvent.contextMenu(screen.getByRole('link', { name: /钱七/ }), { clientX: 20, clientY: 20 })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '下移' }))

    await waitFor(() => expect(names().slice(3)).toEqual(['孙八', '钱七']))
    const puts = () =>
      fetchMock.mock.calls.filter(([url]) => String(url) === '/api/chats/recent-order').map(([, init]) => init as RequestInit)
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(puts()[0].method).toBe('PUT')
    expect(JSON.parse(puts()[0].body as string)).toEqual({ ids: ['r1', 'r2'] })

    // 排过以后标题旁边有「按时间排」，点了回到按时间排（钱七更新，在前）
    fireEvent.click(await screen.findByRole('button', { name: '按时间排' }))
    await waitFor(() => expect(names().slice(3)).toEqual(['钱七', '孙八']))
    await waitFor(() => expect(puts()).toHaveLength(2))
    expect(puts()[1].method).toBe('DELETE')
    expect(screen.queryByRole('button', { name: '按时间排' })).not.toBeInTheDocument()
  })

  it('after manual ordering a newer message does not move a chat; a chat without a position goes on top', async () => {
    open((server) => {
      // 手动排过：孙八在前、钱七在后（虽然钱七更新）；再来一个没排过位置的新聊天
      Object.assign(server.find((c) => c.id === 'r1')!, { recentPosition: 1 })
      Object.assign(server.find((c) => c.id === 'r2')!, { recentPosition: 2, lastMessageAt: '2026-12-09T00:00:00Z' })
      server.push(dm('n1', 'u3', { lastMessageAt: '2026-12-03T00:00:00Z' }))
    })
    await screen.findByRole('link', { name: /孙八/ })
    expect(names().slice(3)).toEqual(['李娜', '孙八', '钱七'])
    expect(screen.getByRole('button', { name: '按时间排' })).toBeInTheDocument()
  })

  it('Esc closes the menu and focus goes back to the item', async () => {
    open()
    await settled()
    const item = await screen.findByRole('link', { name: /李娜/ })
    fireEvent.contextMenu(item, { clientX: 20, clientY: 20 })
    const menu = await screen.findByRole('menu')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '上移' })).toHaveFocus())
    fireEvent.keyDown(menu, { key: 'Escape' })

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(item).toHaveFocus()
  })

  it('arrow keys move through the menu items and skip disabled ones', async () => {
    open()
    await settled()
    fireEvent.contextMenu(await screen.findByRole('link', { name: /王芳/ }), { clientX: 20, clientY: 20 })
    const menu = await screen.findByRole('menu')
    // 第一项「上移」是禁用的，第一个能用的是「下移」
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '下移' })).toHaveFocus())
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByRole('menuitem', { name: '取消置顶' })).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(screen.getByRole('menuitem', { name: '下移' })).toHaveFocus()
  })

  it('keyboard drag: space, arrow up, space moves a pinned item up', async () => {
    // jsdom 不排版：按在列表里的顺序给每一项一个竖排的位置，dnd-kit 才知道谁在谁上面
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const li = this.closest('.convo-list li')
      const all = Array.from(document.querySelectorAll('.convo-list li'))
      const top = li ? all.indexOf(li as HTMLElement) * 40 : 0
      return { x: 0, y: top, top, bottom: top + 36, left: 0, right: 200, width: 200, height: 36, toJSON() {} }
    })
    try {
      const { fetchMock } = open()
      const third = await screen.findByRole('link', { name: /赵六/ })
      third.focus()
      fireEvent.keyDown(third, { code: 'Space', key: ' ' })
      await waitFor(() => expect(screen.getByText(/拿起了/)).toBeInTheDocument())
      fireEvent.keyDown(document, { code: 'ArrowUp', key: 'ArrowUp' })
      fireEvent.keyDown(document, { code: 'Space', key: ' ' })

      await waitFor(() => expect(pinCalls(fetchMock)).toEqual([{ id: 'p3', body: { pinned: true, afterId: 'p1' } }]))
    } finally {
      rect.mockRestore()
    }
  })

  it('pinned and Recent items have the drag grip, and it is hidden from screen readers', async () => {
    open()
    await screen.findByRole('link', { name: /王芳/ })
    const withGrip = Array.from(document.querySelectorAll('.convo-list li'))
      .filter((li) => li.querySelector('.convo-grip'))
      .map((li) => li.querySelector('.convo-name')?.textContent?.replace(/，.*$/, ''))
    expect(withGrip).toEqual(['王芳', '李娜', '赵六', '钱七', '孙八'])
    expect(document.querySelector('.convo-grip')).toHaveAttribute('aria-hidden', 'true')
  })

  it('a picked-up item floats (raised and slightly bigger) and no drop line is drawn', async () => {
    open()
    const third = await screen.findByRole('link', { name: /赵六/ })
    third.focus()
    fireEvent.keyDown(third, { code: 'Space', key: ' ' })
    const li = third.closest('li')!
    await waitFor(() => expect(li).toHaveClass('is-dragging'))
    expect(li.style.transform).toContain('scale(1.02)')
    fireEvent.keyDown(document, { code: 'ArrowUp', key: 'ArrowUp' })
    expect(document.querySelector('[class*="is-drop-"]')).toBeNull()
    fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' })
    await waitFor(() => expect(li).not.toHaveClass('is-dragging'))
    expect(li.style.transform).not.toContain('scale')
  })

  it('a chat from Recent follows the drag too (dnd-kit only moves the pinned ones by itself)', async () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const li = this.closest('.convo-list li')
      const all = Array.from(document.querySelectorAll('.convo-list li'))
      const top = li ? all.indexOf(li as HTMLElement) * 40 : 0
      return { x: 0, y: top, top, bottom: top + 36, left: 0, right: 200, width: 200, height: 36, toJSON() {} }
    })
    try {
      open()
      const recent = await screen.findByRole('link', { name: /钱七/ })
      recent.focus()
      fireEvent.keyDown(recent, { code: 'Space', key: ' ' })
      const li = recent.closest('li')!
      await waitFor(() => expect(li).toHaveClass('is-dragging'))
      fireEvent.keyDown(document, { code: 'ArrowUp', key: 'ArrowUp' })
      await waitFor(() => expect(li.style.transform).toMatch(/translate3d\(0px, -\d+px, 0(px)?\)/))
      fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' })
      await waitFor(() => expect(li).not.toHaveClass('is-dragging'))
      expect(li.style.transform).toBe('')
    } finally {
      rect.mockRestore()
    }
  })

  it('a touch long-press picks the item up with a short vibration', async () => {
    const vibrate = vi.fn(() => true)
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { vibrate }))
    open()
    const second = await screen.findByRole('link', { name: /李娜/ })
    fireEvent.touchStart(second, { touches: [{ clientX: 10, clientY: 10 }] })
    await waitFor(() => expect(vibrate).toHaveBeenCalledWith(15), { timeout: 1500 })
    expect(second.closest('li')).toHaveClass('is-dragging')
    fireEvent.touchEnd(second, { touches: [], changedTouches: [{ clientX: 10, clientY: 10 }] })
    await waitFor(() => expect(second.closest('li')).not.toHaveClass('is-dragging'))
    // 松手后会拦下浏览器补的下一个 click（300ms 内有效）：等它过期，免得把下一个测试的点击拦掉
    await new Promise((r) => setTimeout(r, 400))
  })

  it('clicking an item still opens the chat', async () => {
    const { router } = open()
    const item = await screen.findByRole('link', { name: /王芳/ })
    fireEvent.click(item)
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/p1'))
  })

  it('the menu is not hidden when it takes focus, or real browsers would ignore the focus', async () => {
    open()
    await settled()
    const seen: string[] = []
    const focus = HTMLElement.prototype.focus
    const spy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, o) {
      if (this.getAttribute('role') === 'menuitem') seen.push(getComputedStyle(this).visibility)
      focus.call(this, o)
    })
    try {
      fireEvent.contextMenu(await screen.findByRole('link', { name: /李娜/ }), { clientX: 20, clientY: 20 })
      await waitFor(() => expect(screen.getByRole('menuitem', { name: '上移' })).toHaveFocus())
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((v) => v !== 'hidden')).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('longPressPoint: a touch long-press that did not move opens the menu', () => {
  const touchStart = { touches: [{ clientX: 30, clientY: 40 }] } as unknown as Event
  it('returns the finger position when it did not move', () => {
    expect(longPressPoint(touchStart, { x: 0, y: 0 })).toEqual({ x: 30, y: 40 })
    expect(longPressPoint(touchStart, { x: 3, y: 4 })).toEqual({ x: 30, y: 40 })
  })
  it('returns null when the finger moved, i.e. a real drag', () => {
    expect(longPressPoint(touchStart, { x: 0, y: 12 })).toBeNull()
  })
  it('returns null when the finger went away and came back: the max movement counts, not where it ended', () => {
    expect(longPressPoint(touchStart, { x: 40, y: 90 })).toBeNull()
  })
  it('returns null for mouse and keyboard drags (no touches)', () => {
    expect(longPressPoint(new Event('pointerdown'), { x: 0, y: 0 })).toBeNull()
    expect(longPressPoint(new Event('keydown'), { x: 0, y: 0 })).toBeNull()
    expect(longPressPoint(null, { x: 0, y: 0 })).toBeNull()
  })
})
