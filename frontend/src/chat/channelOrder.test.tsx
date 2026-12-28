import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { keyboardDrag } from '../test/keyboardDrag'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

const channel = (id: string, name: string, patch: Partial<Conversation> = {}): Conversation => ({
  id,
  teamId: 't1',
  type: 'channel',
  name,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 1,
  lastReadSeq: 1,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

// 默认顺序：综合（默认频道）在前，其余按名字
const channels = [channel('c2', 'b-design'), channel('c1', '综合', { isDefault: true }), channel('c3', 'a-dev')]

function open(seed?: (server: Conversation[]) => void, path = '/t/t1/c/c1') {
  const server = channels.map((c) => ({ ...c }))
  seed?.(server)
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') {
      return {
        status: 200,
        body: {
          id: 'u1',
          email: 'ana@kunzz.example',
          displayName: 'Ana',
          companyName: 'K',
          role: 'employee',
          locale: 'zh-CN',
          theme: 'system',
          policyAccepted: true,
          avatarUrl: null,
        },
      }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'IT', role: 'member', memberCount: 1 }] }
    if (url.startsWith('/api/teams/t1/conversations')) return { status: 200, body: server }
    if (url.startsWith('/api/teams/t1/members')) return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/teams/t1/channel-order') {
      // 学服务器：整份顺序编成 1..n，别的清空；DELETE 全清
      const ids = method === 'PUT' ? (JSON.parse(init!.body as string) as { ids: string[] }).ids : []
      for (const c of server) {
        const i = ids.indexOf(c.id)
        Object.assign(c, i >= 0 ? { recentPosition: i + 1, pinned: false, pinPosition: null } : { recentPosition: null })
      }
      return { status: 204 }
    }
    const topicOrder = url.match(/^\/api\/conversations\/(\w+)\/topic-order$/)
    if (topicOrder && method === 'PUT') {
      const ids = (JSON.parse(init!.body as string) as { ids: string[] }).ids
      for (const c of server.filter((x) => x.parentId === topicOrder[1])) {
        const i = ids.indexOf(c.id)
        c.recentPosition = i >= 0 ? i + 1 : null
      }
      return { status: 204 }
    }
    if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    return { status: 404, body: { code: 'unknown' } }
  }
  return renderAt(path, handler)
}

const names = () =>
  Array.from(document.querySelectorAll('.convo-list .convo-name')).map((n) => n.firstChild?.textContent ?? '')

// 电脑上「频道按名字排」在团队名右边的 ⋯ 菜单里：打开看一眼再关掉
async function expectNoSortItem() {
  fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
  const menu = await screen.findByRole('menu')
  expect(within(menu).queryByRole('menuitem', { name: '频道按名字排' })).not.toBeInTheDocument()
  fireEvent.keyDown(menu, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
}

describe('team channels: each person orders their own', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('moving a channel down saves the whole order for this team, and Sort by name goes back', async () => {
    const { fetchMock } = open()
    await screen.findByRole('link', { name: /a-dev/ })
    await waitFor(() => expect(names()).toEqual(['综合', 'a-dev', 'b-design']))
    // 电脑上开话题走 ⋯ 菜单，频道右边没有「＋」
    expect(screen.queryByRole('button', { name: '在「a-dev」里新建' })).not.toBeInTheDocument()
    // 还没排过：团队名右边 ⋯ 里没有「频道按名字排」
    await expectNoSortItem()

    const calls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url) === '/api/teams/t1/channel-order').map(([, init]) => init as RequestInit)
    await keyboardDrag(screen.getByRole('link', { name: /综合/ }), 'ArrowDown', async () => {
      await waitFor(() => expect(names()).toEqual(['a-dev', '综合', 'b-design']))
      await waitFor(() => expect(calls()).toHaveLength(1))
    })
    expect(calls()[0].method).toBe('PUT')
    expect(JSON.parse(calls()[0].body as string)).toEqual({ ids: ['c3', 'c1', 'c2'] })

    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '频道按名字排' }))
    await waitFor(() => expect(names()).toEqual(['综合', 'a-dev', 'b-design']))
    await waitFor(() => expect(calls()).toHaveLength(2))
    expect(calls()[1].method).toBe('DELETE')
    await expectNoSortItem()
  })

  it('topics under a channel can be dragged into my own order, without touching the channel order', async () => {
    const { fetchMock } = open((server) => {
      // a-dev 下面两个话题：没排过时最近有消息的在前
      const topic = (id: string, name: string, at: string) =>
        channel(id, name, { parentId: 'c3', parentName: 'a-dev', isPrivate: false, lastMessageAt: at })
      server.push(topic('tp1', '需求', '2026-12-09T01:00:00Z'), topic('tp2', 'Bug', '2026-12-09T02:00:00Z'))
    })
    const branch = await screen.findByRole('list', { name: '# a-dev 的话题' })
    const topicNames = () => Array.from(branch.querySelectorAll('a .topic-name')).map((n) => n.firstChild?.textContent ?? '')
    await waitFor(() => expect(topicNames()).toEqual(['Bug', '需求']))

    const calls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url) === '/api/conversations/c3/topic-order').map(([, init]) => init as RequestInit)
    await keyboardDrag(
      within(branch).getByRole('link', { name: /需求/ }),
      'ArrowUp',
      async () => {
        await waitFor(() => expect(topicNames()).toEqual(['需求', 'Bug']))
        await waitFor(() => expect(calls()).toHaveLength(1))
      },
      '.topic-branch li',
    )
    expect(JSON.parse(calls()[0].body as string)).toEqual({ ids: ['tp1', 'tp2'] })
    // 频道的顺序没动（没有存频道顺序，也没出现「频道按名字排」）
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/teams/t1/channel-order')).toBe(false)
    expect(names()).toEqual(['综合', 'a-dev', 'b-design'])
    await expectNoSortItem()
  })

  it('shows the saved order; a new channel without a position goes on top', async () => {
    open((server) => {
      Object.assign(server.find((c) => c.id === 'c2')!, { recentPosition: 1 })
      Object.assign(server.find((c) => c.id === 'c1')!, { recentPosition: 2 })
    })
    await screen.findByRole('link', { name: /a-dev/ })
    await waitFor(() => expect(names()).toEqual(['a-dev', 'b-design', '综合']))
    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    expect(await screen.findByRole('menuitem', { name: '频道按名字排' })).toBeInTheDocument()
  })
})

describe('team channels on the phone Teams page', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(true)
  })
  afterEach(() => vi.unstubAllGlobals())

  const channelNames = () =>
    Array.from(document.querySelectorAll('.team-channels .convo-name')).map((n) => n.firstChild?.textContent ?? '')

  it('the menu moves a channel, the ⋯ sheet sorts by name again; pinned ones stay on top with a pin', async () => {
    const { fetchMock } = open((server) => {
      Object.assign(server.find((c) => c.id === 'c2')!, { pinned: true, pinPosition: 1 })
    }, '/teams')
    await waitFor(() => expect(channelNames()).toEqual(['b-design', '综合', 'a-dev']))
    // 置顶的带图钉，也能拖（有把手）
    const pinnedItem = screen.getByRole('link', { name: /b-design/ }).closest('li')!
    expect(pinnedItem).toHaveClass('is-sortable')

    // 手机上没有 ⋯，频道右边留着「＋」
    expect(screen.getByRole('button', { name: '在「综合」里新建' })).toBeInTheDocument()
    // 长按菜单里只有置顶和新话题，排顺序靠拖
    fireEvent.contextMenu(screen.getByRole('link', { name: /综合/ }), { clientX: 20, clientY: 20 })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['置顶', '新话题'])
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    const calls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url) === '/api/teams/t1/channel-order').map(([, init]) => init as RequestInit)
    await keyboardDrag(
      screen.getByRole('link', { name: /综合/ }),
      'ArrowDown',
      async () => {
        await waitFor(() => expect(channelNames()).toEqual(['b-design', 'a-dev', '综合']))
        await waitFor(() => expect(calls()).toHaveLength(1))
      },
      '.team-channels li',
    )
    expect(JSON.parse(calls()[0].body as string)).toEqual({ ids: ['c3', 'c1'] })

    fireEvent.click(screen.getByRole('button', { name: '「IT」的更多操作' }))
    fireEvent.click(await screen.findByRole('button', { name: '频道按名字排' }))
    await waitFor(() => expect(channelNames()).toEqual(['b-design', '综合', 'a-dev']))
    await waitFor(() => expect(calls()).toHaveLength(2))
    expect(calls()[1].method).toBe('DELETE')
  })

  it('the ⋯ sheet has no Sort by name when channels were never ordered', async () => {
    open(undefined, '/teams')
    await waitFor(() => expect(channelNames()).toEqual(['综合', 'a-dev', 'b-design']))
    fireEvent.click(screen.getByRole('button', { name: '「IT」的更多操作' }))
    expect(await screen.findByRole('link', { name: '成员' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '频道按名字排' })).not.toBeInTheDocument()
  })
})
