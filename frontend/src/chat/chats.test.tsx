import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Me, Member, SearchHit, Team } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { handle } from './realtime'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

const conversation = (patch: Partial<Conversation>): Conversation => ({
  id: 'x',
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
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

interface Person {
  id: string
  displayName: string
  email: string
  avatarUrl: string | null
  active: boolean
}

const people: Person[] = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: '王芳', email: 'wang@kunzz.example', avatarUrl: null, active: true },
  { id: 'u3', displayName: '李娜', email: 'li@kunzz.example', avatarUrl: null, active: true },
]

const member = (userId: string, role: Member['role'] = 'member'): Member => {
  const p = people.find((x) => x.id === userId)!
  return { userId, displayName: p.displayName, email: p.email, role, joinedAt: '2026-12-01T00:00:00Z', avatarUrl: null }
}

interface Backend {
  me?: Me
  teams?: Team[]
  chats?: Conversation[]
  channels?: Conversation[]
  members?: Member[]
  people?: Person[]
  hits?: SearchHit[]
}

/** 假后端：按地址回 JSON；返回的 state 可以在测试里改（比如团队被删了） */
function backend(opts: Backend = {}) {
  const state = {
    teams: opts.teams ?? [],
    chats: opts.chats ?? [],
    people: opts.people ?? people,
  }
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') return { status: 200, body: opts.me ?? me() }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams' && method === 'GET') return { status: 200, body: state.teams }
    if (url === '/api/chats' && method === 'GET') return { status: 200, body: state.chats }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
      const ids = u.searchParams.get('ids')!.split(',')
      return { status: 200, body: state.people.filter((p) => ids.includes(p.id)) }
    }
    if (u.pathname === '/api/users') {
      const q = (u.searchParams.get('query') ?? '').toLowerCase()
      return { status: 200, body: state.people.filter((p) => p.id !== 'u1' && p.displayName.toLowerCase().includes(q)) }
    }
    if (/^\/api\/teams\/t1\/conversations/.test(url)) return { status: 200, body: opts.channels ?? [] }
    if (/^\/api\/teams\/t1\/members/.test(url) && method === 'GET') return { status: 200, body: opts.members ?? [] }
    if (u.pathname === '/api/search') return { status: 200, body: { results: opts.hits ?? [], hasMore: false } }
    if (url.startsWith('/api/conversations/') && url.includes('/messages') && method === 'GET') {
      return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { state, handler }
}

const callsTo = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], method: string, path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url) === path && ((init as RequestInit | undefined)?.method ?? 'GET') === method)
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)
/** 像真的鼠标点：焦点先到按钮上，再点（fireEvent.click 本身不挪焦点） */
const press = (el: HTMLElement) => {
  el.focus()
  fireEvent.click(el)
}

const team = (patch: Partial<Team> = {}): Team => ({ id: 't1', name: 'IT', role: 'member', memberCount: 2, ...patch })
const general = conversation({ id: 'c1', teamId: 't1', type: 'channel', name: 'General', isDefault: true })

describe('company chats', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    // jsdom 没有 matchMedia：聊天首页要分手机和电脑
    stubViewport(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('homeGoesToChats: signed in, / goes to the chats even without any team', async () => {
    const { handler } = backend()
    const { router } = renderAt('/', handler)

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    expect(await screen.findByRole('complementary', { name: '聊天' })).toBeInTheDocument()
    expect(await screen.findByText('还没有聊天。点「新聊天」找同事聊天。')).toBeInTheDocument()
    expect(screen.queryByText(/创建团队/)).not.toBeInTheDocument()
  })

  it('desktop chat rows show the last message time, unread ones in the accent style; channels have no time', async () => {
    const at = new Date(2020, 2, 4, 10, 30).toISOString()
    const { handler } = backend({
      teams: [team()],
      chats: [
        conversation({ id: 'd1', lastSeq: 3, lastReadSeq: 1, unreadCount: 2, lastMessageAt: at }),
        conversation({ id: 'd2', memberIds: ['u1', 'u3'], lastMessageAt: null }),
      ],
      channels: [{ ...general, lastMessageAt: at }],
      members: [member('u1'), member('u2')],
    })
    renderAt('/chat', handler)
    const row = (await screen.findByText('王芳')).closest('.convo-item')!
    expect(row).toHaveClass('is-chat', 'is-unread')
    expect(row.querySelector('.convo-time')).toHaveTextContent('2020/3/4')
    expect(row.querySelector('.convo-side .convo-badge')).toHaveTextContent('2')
    expect((await screen.findByText('李娜')).closest('.convo-item')!.querySelector('.convo-time')).toBeNull()
    cleanup()

    renderAt('/t/t1/c/c1', handler)
    const channel = (await screen.findAllByText('General'))[0].closest('.convo-item')!
    expect(channel).not.toHaveClass('is-chat')
    expect(channel.querySelector('.convo-time')).toBeNull()
  })

  it('railShowsUnread: chats and each team tile carry their own count, muted ones left out', async () => {
    const { handler } = backend({
      teams: [team()],
      chats: [conversation({ id: 'd1', unreadCount: 2 }), conversation({ id: 'd2', unreadCount: 5, notifyLevel: 'none' })],
      channels: [
        { ...general, unreadCount: 3 },
        { ...general, id: 'c2', name: 'Random', isDefault: false, unreadCount: 4 },
        { ...general, id: 'c3', name: 'Quiet', isDefault: false, unreadCount: 9, notifyLevel: 'none' },
      ],
    })
    renderAt('/chat', handler)

    const chatsLink = await screen.findByRole('link', { name: '聊天 条未读' })
    await waitFor(() => expect(within(chatsLink).getByTestId('rail-badge')).toHaveTextContent('2'))
    // 竖栏上的「团队」是所有团队的未读加起来
    const teamLink = await screen.findByRole('link', { name: '团队 条未读' })
    await waitFor(() => expect(within(teamLink).getByTestId('rail-badge')).toHaveTextContent('7'))
  })

  it('oldTeamAddressOfAChatRedirects: /t/t1/c/<chat id> opens /chat/c/<chat id>', async () => {
    const { handler } = backend({ teams: [team()], chats: [conversation({ id: 'd1' })], channels: [general] })
    const { router } = renderAt('/t/t1/c/d1', handler)

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/d1'))
  })

  it('chatsLoadFailureShowsAnErrorNotTheEmptyState', async () => {
    const { handler } = backend()
    renderAt('/chat', (url, init) => (url === '/api/chats' ? { status: 500, body: { code: 'boom' } } : handler(url, init)))

    expect(await screen.findByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(screen.queryByText('开始一个新聊天')).not.toBeInTheDocument()
  })

  it('a long chat list draws its first screen first, then every chat, in order', async () => {
    // 第一次只画第一屏（ConversationList 的 firstRows），剩下的页面出来以后接着画；最后一行不能丢
    const chats = Array.from({ length: 45 }, (_, i) =>
      conversation({ id: `g${i + 1}`, type: 'group', name: `群 ${i + 1}`, memberIds: ['u1', 'u2', 'u3'], lastMessageAt: new Date(2020, 0, 1, 0, 60 - i).toISOString() }),
    )
    renderAt('/chat', backend({ chats }).handler)
    expect(await screen.findByText('群 1')).toBeInTheDocument()
    expect(await screen.findByText('群 45')).toBeInTheDocument()
    const names = [...document.querySelectorAll('[data-drag-list="rest"] .convo-item .convo-name')].map((n) => n.getAttribute('title'))
    expect(names).toEqual(chats.map((c) => c.name))
  })

  it('railShowsNoBadgeWithoutUnread', async () => {
    const { handler } = backend({ teams: [team()], chats: [conversation({ id: 'd1' })], channels: [general] })
    renderAt('/chat', handler)

    expect(await screen.findByRole('link', { name: '团队' })).toBeInTheDocument()
    expect(screen.queryByTestId('rail-badge')).not.toBeInTheDocument()
  })

  it('a deleted chat comes back to the list with a new message', async () => {
    const at = new Date(2020, 2, 4, 10, 30).toISOString()
    // 删除了的聊天服务器不在 /api/chats 里返回
    const { state, handler } = backend({
      chats: [conversation({ id: 'd2', memberIds: ['u1', 'u3'], lastSeq: 1, lastMessageAt: new Date(2020, 2, 3).toISOString() })],
    })
    const { router, client } = renderAt('/chat', handler)

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/d2'))
    const list = await screen.findByRole('complementary', { name: '聊天' })
    expect(await within(list).findByText('李娜')).toBeInTheDocument()
    expect(within(list).queryByText('王芳')).not.toBeInTheDocument()

    // 王芳又发了一条：服务器又返回它，回到列表里
    state.chats = [...state.chats, conversation({ id: 'd1', lastSeq: 6, clearedSeq: 5, lastMessageAt: at })]
    act(() =>
      handle(client, 'u1', {
        type: 'message.created',
        conversationId: 'd1',
        seq: 6,
        occurredAt: at,
        data: {
          id: 'm6', conversationId: 'd1', seq: 6, updatedSeq: 6, senderId: 'u2', body: '在吗', createdAt: at,
          editedAt: null, deletedAt: null, reactions: [], mentionIds: [], mentionsAll: false, attachments: [], replyToId: null, replyTo: null,
        },
      } as never),
    )
    expect(await within(list).findByText('王芳')).toBeInTheDocument()
  })

  const stubDialogs = () => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  }
  const twoChats = () =>
    backend({
      chats: [
        conversation({ id: 'd1', lastSeq: 2, lastReadSeq: 2, lastMessageAt: new Date(2020, 2, 4).toISOString() }),
        conversation({ id: 'd2', memberIds: ['u1', 'u3'], lastSeq: 1, lastReadSeq: 1, lastMessageAt: new Date(2020, 2, 3).toISOString() }),
      ],
    })

  it('clearing a chat keeps it open and in the list', async () => {
    stubDialogs()
    const { handler } = twoChats()
    const { router } = renderAt('/chat/c/d1', (url, init) => {
      if (url === '/api/conversations/d1/clear') return { status: 200, body: { clearedSeq: 2 } }
      if (url === '/api/conversations/d1/read') return { status: 204 }
      return handler(url, init)
    })
    const list = await screen.findByRole('complementary', { name: '聊天' })
    expect(await within(list).findByText('王芳')).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '清空聊天记录' }))
    const box = await screen.findByRole('dialog', { name: '清空聊天记录？' })
    fireEvent.click(within(box).getByRole('button', { name: '清空' }))

    await waitFor(() => expect(box).not.toHaveAttribute('open'))
    expect(router.state.location.pathname).toBe('/chat/c/d1')
    expect(within(list).getByText('王芳')).toBeInTheDocument()
  })

  it('deleting a chat goes back to /chat and drops it from the list', async () => {
    stubDialogs()
    const { state, handler } = twoChats()
    const { router, fetchMock } = renderAt('/chat/c/d1', (url, init) => {
      if (url === '/api/conversations/d1/remove') {
        state.chats = state.chats.filter((c) => c.id !== 'd1')
        return { status: 204 }
      }
      return handler(url, init)
    })
    const list = await screen.findByRole('complementary', { name: '聊天' })
    expect(await within(list).findByText('王芳')).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除聊天' }))
    const box = await screen.findByRole('dialog', { name: '删除这个聊天？' })
    fireEvent.click(within(box).getByRole('button', { name: '删除' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/d2'))
    await waitFor(() => expect(within(list).queryByText('王芳')).not.toBeInTheDocument())
    // 没打开过消息也清到列表里看到的最后一条
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/conversations/d1/remove')[0])).toEqual({ upToSeq: 2 })
  })

  it('a chat can be deleted from the list menu without opening it', async () => {
    stubDialogs()
    const { state, handler } = twoChats()
    const { router } = renderAt('/chat/c/d2', (url, init) => {
      if (url === '/api/conversations/d1/remove') {
        state.chats = state.chats.filter((c) => c.id !== 'd1')
        return { status: 204 }
      }
      return handler(url, init)
    })
    const list = await screen.findByRole('complementary', { name: '聊天' })
    fireEvent.contextMenu(await within(list).findByRole('link', { name: /王芳/ }), { clientX: 20, clientY: 20 })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '删除聊天' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: '删除这个聊天？' })).getByRole('button', { name: '删除' }))

    await waitFor(() => expect(within(list).queryByText('王芳')).not.toBeInTheDocument())
    // 开着的是别的聊天：留在那里
    expect(router.state.location.pathname).toBe('/chat/c/d2')
  })

  // 电脑上一打开就能打字；手机上不自动进输入状态（不弹键盘挡住名单），想搜再点
  // （浏览器打开弹窗时自己把焦点给第一个输入框；手机上改成给弹窗本身。jsdom 不会自己给，这里只测手机）
  it('newChatSearchFocus: on the phone the dialog itself gets focus, not the search box', async () => {
    stubViewport(true)
    renderAt('/chat', backend().handler)
    fireEvent.click(await screen.findByRole('button', { name: '新聊天' }))
    await screen.findByLabelText('搜索同事（名字或邮箱）')
    expect(screen.getByLabelText('搜索同事（名字或邮箱）')).not.toHaveFocus()
    expect(screen.getByRole('dialog', { name: '新聊天', hidden: true })).toHaveFocus()
  })

  it('newChatPicksColleagues: one colleague opens a dm', async () => {
    const { handler } = backend()
    const { fetchMock, router } = renderAt('/chat', (url, init) => {
      if (url === '/api/chats' && init?.method === 'POST') {
        return { status: 201, body: conversation({ id: 'c9', memberIds: ['u1', 'u2'] }) }
      }
      return handler(url, init)
    })

    fireEvent.click((await screen.findAllByRole('button', { name: '新聊天' }))[0])
    fireEvent.change(screen.getByLabelText('搜索同事（名字或邮箱）'), { target: { value: '王' } })
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith(`/api/users?query=${encodeURIComponent('王')}`))).toBe(true),
    )
    fireEvent.click(await screen.findByRole('button', { name: /王芳/, hidden: true }))
    expect(screen.getByText('wang@kunzz.example')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '开始私聊', hidden: true }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/c9'))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/chats')[0])).toEqual({ userIds: ['u2'] })
  })

  it('newChatPicksColleagues: two or more colleagues turn it into a new group, named after us when no name is typed', async () => {
    const { handler } = backend()
    const { fetchMock, router } = renderAt('/chat', (url, init) => {
      if (url === '/api/chats/groups' && init?.method === 'POST') {
        return { status: 201, body: conversation({ id: 'g1', type: 'group', name: 'Ana、王芳、李娜', memberIds: ['u1', 'u2', 'u3'] }) }
      }
      return handler(url, init)
    })

    fireEvent.click((await screen.findAllByRole('button', { name: '新聊天' }))[0])
    fireEvent.click(await screen.findByRole('button', { name: /王芳/, hidden: true }))
    // 选 1 个人还是私聊：没有群名
    expect(screen.getByRole('dialog', { name: '新聊天', hidden: true })).toBeInTheDocument()
    expect(screen.queryByLabelText('群名')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /李娜/, hidden: true }))
    // 选第 2 个（加上自己 3 人）：变成新建群组
    expect(screen.getByRole('dialog', { name: '新建群组', hidden: true })).toBeInTheDocument()
    expect(screen.getByText('已选 2 人，加上你共 3 人')).toBeInTheDocument()
    expect(screen.getByLabelText('群名')).toHaveAttribute('placeholder', '群名（不填就用「Ana、王芳、李娜」）')
    // 框里没字时按退格去掉最后选的人：回到私聊，再选回来
    fireEvent.keyDown(screen.getByLabelText('搜索同事（名字或邮箱）'), { key: 'Backspace' })
    expect(screen.queryByLabelText('群名')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '开始私聊', hidden: true })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: /李娜/, hidden: true }))
    fireEvent.click(screen.getByRole('button', { name: '建群', hidden: true }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/g1'))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/chats/groups')[0])).toEqual({ name: 'Ana、王芳、李娜', userIds: ['u2', 'u3'] })
    expect(callsTo(fetchMock, 'POST', '/api/chats')).toHaveLength(0)
  })

  it('newChatPicksColleagues: a typed group name is trimmed and used', async () => {
    const { handler } = backend()
    const { fetchMock, router } = renderAt('/chat', (url, init) => {
      if (url === '/api/chats/groups' && init?.method === 'POST') {
        return { status: 201, body: conversation({ id: 'g7', type: 'group', name: '项目A', memberIds: ['u1', 'u2', 'u3'] }) }
      }
      return handler(url, init)
    })

    fireEvent.click((await screen.findAllByRole('button', { name: '新聊天' }))[0])
    fireEvent.click(await screen.findByRole('button', { name: /王芳/, hidden: true }))
    fireEvent.click(screen.getByRole('button', { name: /李娜/, hidden: true }))
    // 选上的人是搜索框里的小标签
    expect(within(screen.getByRole('list', { name: '已选 2 人', hidden: true })).getByText('王芳')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('群名'), { target: { value: '  项目A ' } })
    fireEvent.click(screen.getByRole('button', { name: '建群', hidden: true }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/g7'))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/chats/groups')[0])).toEqual({ name: '项目A', userIds: ['u2', 'u3'] })
  })

  it('newChatPicksColleagues: 全选 picks everyone in the list (a group), 全不选 clears them again', async () => {
    const { handler } = backend()
    const { fetchMock } = renderAt('/chat', handler)

    fireEvent.click((await screen.findAllByRole('button', { name: '新聊天' }))[0])
    await screen.findByRole('button', { name: /王芳/, hidden: true })
    // 能全选时一次拉 50 个
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('limit=50'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '全选', hidden: true }))
    const dialog = screen.getByRole('dialog', { name: '新建群组', hidden: true })
    // 只数弹窗里按下的人（列表上面的筛选胶囊「全部」也是按下的按钮）
    const rows = within(dialog).getAllByRole('button', { pressed: true, hidden: true })
    expect(rows.length).toBeGreaterThan(1)
    expect(screen.getByText(`已选 ${rows.length} 人，加上你共 ${rows.length + 1} 人`)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '全不选', hidden: true }))
    const cleared = screen.getByRole('dialog', { name: '新聊天', hidden: true })
    expect(within(cleared).queryAllByRole('button', { pressed: true, hidden: true })).toHaveLength(0)
  })

  it('newChatPicksColleagues: one button next to the 聊天 heading, no separate new group button', async () => {
    const { handler } = backend()
    renderAt('/chat', handler)
    const column = await screen.findByRole('complementary', { name: '聊天' })
    expect(within(column).getByRole('heading', { name: '聊天' })).toBeInTheDocument()
    expect(within(column).getByRole('button', { name: '新聊天' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新建群组' })).not.toBeInTheDocument()
    fireEvent.click(within(column).getByRole('button', { name: '新聊天' }))
    expect(await screen.findByRole('dialog', { name: '新聊天' })).toBeInTheDocument()
  })

  it('the chats column has a search box that filters chats by name; Escape clears it', async () => {
    const { handler } = backend({
      chats: [
        conversation({ id: 'd1' }),
        conversation({ id: 'd2', memberIds: ['u1', 'u3'] }),
        conversation({ id: 'g1', type: 'group', name: '项目组', memberIds: ['u1', 'u2', 'u3'] }),
      ],
    })
    renderAt('/chat', handler)
    const column = await screen.findByRole('complementary', { name: '聊天' })
    await within(column).findByText('王芳')
    const box = within(column).getByRole('searchbox', { name: '搜索聊天' })

    // 群名对不上，但群里有李娜，也算
    fireEvent.change(box, { target: { value: '李' } })
    expect(within(column).queryByText('王芳')).not.toBeInTheDocument()
    expect(within(column).getByText('李娜')).toBeInTheDocument()
    expect(within(column).getByText('项目组')).toBeInTheDocument()

    fireEvent.change(box, { target: { value: '没有这个人' } })
    expect(within(column).getByText('没有名字对得上的聊天。')).toBeInTheDocument()

    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box).toHaveValue('')
    expect(within(column).getByText('王芳')).toBeInTheDocument()
  })

  it('the top search box is only on chats and teams; elsewhere Ctrl+K opens the search page', async () => {
    const { handler } = backend({ teams: [team()], channels: [general], members: [member('u1'), member('u2')] })
    const { router } = renderAt('/chat', handler)
    const topBox = () => screen.queryByRole('combobox', { name: '搜索同事、消息和文件名' })
    await waitFor(() => expect(topBox()).toBeInTheDocument())

    await act(() => router.navigate('/t/t1/c/c1'))
    await waitFor(() => expect(topBox()).toBeInTheDocument())

    await act(() => router.navigate('/settings/appearance'))
    await waitFor(() => expect(topBox()).not.toBeInTheDocument())
    // 整条顶栏都不画，不留空白
    expect(document.querySelector('.titlebar-web')).toBeNull()
    expect(document.querySelector('.app')).toHaveClass('no-topbar')
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
  })

  it('inactiveDmShowsNotice: the composer is replaced when the other person is disabled', async () => {
    const { handler } = backend({
      chats: [conversation({ id: 'd1' })],
      people: people.map((p) => (p.id === 'u2' ? { ...p, active: false } : p)),
    })
    renderAt('/chat/c/d1', handler)

    expect(await screen.findByText('这个账号已停用')).toBeInTheDocument()
    // 名字还在（停用的人也查得到）
    expect(await screen.findByRole('heading', { name: '王芳', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /王芳/ })).not.toBeInTheDocument()
  })

  it('inactiveDmShowsNotice: an active partner gets the normal composer', async () => {
    const { handler } = backend({ chats: [conversation({ id: 'd1' })] })
    renderAt('/chat/c/d1', handler)

    expect(await screen.findByRole('combobox', { name: /王芳/ })).toBeInTheDocument()
    expect(screen.queryByText('这个账号已停用')).not.toBeInTheDocument()
  })

  it('teamPageHasOnlyChannels: no direct messages or invites; members cannot create channels', async () => {
    const { handler } = backend({ teams: [team()], channels: [general], members: [member('u1'), member('u2')] })
    renderAt('/t/t1', handler)

    expect(await screen.findByRole('link', { name: /General/ })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '私聊' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /邀请/ })).not.toBeInTheDocument()
    // 新建频道在团队名右边的 ⋯ 菜单里，普通成员没有；也没有「浏览频道」了
    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    const menu = await screen.findByRole('menu', { name: '「IT」的更多操作' })
    expect(within(menu).getByRole('menuitem', { name: '成员' })).toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '浏览频道' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '新建频道' })).not.toBeInTheDocument()
  })

  it('teamPageHasOnlyChannels: a team leader can create channels', async () => {
    const { handler } = backend({ teams: [team({ role: 'admin' })], channels: [general], members: [member('u1', 'admin')] })
    renderAt('/t/t1', handler)

    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    expect(await screen.findByRole('menuitem', { name: '新建频道' })).toBeInTheDocument()
  })

  it('newPrivateChannel: picks team members in a second step before creating', async () => {
    // jsdom 没有 showModal：补一个，弹窗才看得到
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
    const { handler } = backend({
      teams: [team({ role: 'admin' })],
      channels: [general],
      members: [member('u1', 'admin'), member('u2')],
    })
    const { fetchMock } = renderAt('/t/t1', (url, init) =>
      url === '/api/teams/t1/channels' && init?.method === 'POST'
        ? { status: 201, body: conversation({ id: 'c9', teamId: 't1', type: 'channel', name: '项目', isPrivate: true }) }
        : handler(url, init),
    )

    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '新建频道' }))
    const form = await screen.findByRole('dialog', { name: '新建频道' })
    fireEvent.change(within(form).getByLabelText('频道名'), { target: { value: '项目' } })
    // 不再分标准、私密：直接下一步选人
    expect(within(form).queryByRole('radio')).not.toBeInTheDocument()
    fireEvent.click(within(form).getByRole('button', { name: '下一步' }))

    const pick = await screen.findByRole('dialog', { name: '选「项目」的成员' })
    // 只列团队里的人（写角色），不在团队的同事（李娜）不列；不列自己
    expect(within(pick).queryByRole('button', { name: /Ana/ })).not.toBeInTheDocument()
    // 选了人：搜索词清掉、光标还在框里，选的人变成框里的小标签
    const search = within(pick).getByRole('searchbox', { name: '搜索名字' })
    fireEvent.change(search, { target: { value: '王' } })
    const results = within(pick).getByRole('list', { name: '搜索名字' })
    press(await within(results).findByRole('button', { name: /王芳/ }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(within(pick).getByRole('button', { name: '不选 王芳' })).toBeInTheDocument()
    expect(within(results).getByRole('button', { name: /王芳/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(pick).queryByRole('button', { name: /李娜/ })).not.toBeInTheDocument()
    fireEvent.click(within(pick).getByRole('button', { name: '创建频道' }))
    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/teams/t1/channels')).toHaveLength(1))
    expect(JSON.parse(callsTo(fetchMock, 'POST', '/api/teams/t1/channels')[0][1]!.body as string)).toEqual({
      name: '项目',
      isPrivate: true,
      memberIds: ['u2'],
    })
  })

  it('members page on desktop: a searchable list, a click opens the person card, leaders tagged', async () => {
    const { handler } = backend({ teams: [team()], members: [member('u1'), member('u2', 'admin'), member('u3')] })
    renderAt('/t/t1/members', handler)
    const list = await screen.findByRole('region', { name: 'IT 的成员' })
    expect(await within(list).findByText('负责人', { selector: '.group-member-badge' })).toBeInTheDocument()
    // 上面横幅写团队名和人数，没有管理用的按钮
    expect(screen.getByRole('heading', { name: '成员', level: 1 })).toBeInTheDocument()
    expect(document.querySelector('.manage-meta')).toHaveTextContent('3 位成员 · 1 位负责人')
    expect(screen.queryByRole('button', { name: '添加成员' })).not.toBeInTheDocument()
    // 点李娜：弹出她的资料卡
    fireEvent.click(within(list).getByText('李娜'))
    await waitFor(() => expect(document.querySelector('.person-dialog .person-card-name')).toHaveTextContent('李娜'))
    // 搜不到就说没有
    fireEvent.change(within(list).getByRole('searchbox', { name: '搜索名字或邮箱' }), { target: { value: 'zzz' } })
    expect(within(list).queryByText('李娜')).toBeNull()
  })

  it('members page on desktop: the company admin stays here and gets the manage card', async () => {
    const { handler } = backend({ me: me({ role: 'superadmin' }), teams: [team()], members: [member('u1'), member('u2')] })
    const { router } = renderAt('/t/t1/members', handler)
    expect(await screen.findByRole('button', { name: /修改 王芳 的角色/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '添加成员' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/t/t1/members')
  })

  it('membersPageAdminControls: a normal member only reads', async () => {
    // 手机上还是原来的成员卡片（电脑上是上面那种一行几个人的名单）
    stubViewport(true)
    const { handler } = backend({ teams: [team()], members: [member('u1'), member('u2', 'admin')] })
    renderAt('/t/t1/members', handler)

    const row = (await screen.findByText('王芳')).closest('tr')!
    expect(within(row).getByText('负责人')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '王芳 的更多操作' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '添加成员' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '退出团队' })).not.toBeInTheDocument()
  })

  it('membersPageAdminControls: the company admin adds, removes and sets leaders here', async () => {
    stubViewport(true)
    const { handler } = backend({
      me: me({ role: 'superadmin' }),
      teams: [team()],
      members: [member('u1'), member('u2')],
      people: [...people, { id: 'u4', displayName: '李明', email: 'liming@kunzz.example', avatarUrl: null, active: true }],
    })
    const { fetchMock } = renderAt('/t/t1/members', (url, init) => {
      const method = init?.method ?? 'GET'
      if (url === '/api/teams/t1/members' && method === 'POST') return { status: 200, body: [member('u1'), member('u2'), member('u3')] }
      if (url === '/api/teams/t1/members/u2' && method === 'DELETE') return { status: 204 }
      if (url === '/api/teams/t1/members/u2' && method === 'PATCH') return { status: 200, body: member('u2', 'admin') }
      return handler(url, init)
    })

    // 设为负责人
    fireEvent.click(await screen.findByRole('button', { name: /修改 王芳 的角色/ }))
    fireEvent.click(screen.getByRole('option', { name: /^负责人/ }))
    await waitFor(() => expect(callsTo(fetchMock, 'PATCH', '/api/teams/t1/members/u2')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, 'PATCH', '/api/teams/t1/members/u2')[0])).toEqual({ role: 'admin' })

    // 加人：从公司同事里选，已经在团队里的人不在名单上
    fireEvent.click(screen.getByRole('button', { name: '添加成员' }))
    const add = await screen.findByRole('dialog', { name: '添加成员到「IT」' })
    expect(await within(add).findByRole('button', { name: /李娜/ })).toBeInTheDocument()
    expect(within(add).queryByRole('button', { name: /王芳/ })).not.toBeInTheDocument()
    // 搜「李」选李娜：搜索词清掉、光标留在框里，李娜变成框里的小标签；再选李明
    const search = within(add).getByLabelText('搜索同事（名字或邮箱）')
    const results = within(add).getByRole('list', { name: '搜索名字' })
    fireEvent.change(search, { target: { value: '李' } })
    press(await within(results).findByRole('button', { name: /^李娜/ }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(within(add).getByRole('button', { name: '不选 李娜' })).toBeInTheDocument()
    expect(within(add).getByRole('button', { name: '添加 1 人' })).toBeInTheDocument()
    press(await within(results).findByRole('button', { name: /^李明/ }))
    expect(within(add).getByRole('button', { name: '不选 李明' })).toBeInTheDocument()
    // 名单里选上的人打着勾，再点一下是不选
    expect(within(results).getByRole('button', { name: /^李娜/ })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(add).getByRole('button', { name: '添加 2 人' }))
    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/teams/t1/members')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/teams/t1/members')[0])).toEqual({ userIds: ['u3', 'u4'], role: 'member' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '添加成员到「IT」' })).not.toBeInTheDocument())

    // 移人：在这一行的 ⋯ 里
    fireEvent.click(screen.getByRole('button', { name: '王芳 的更多操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '移出团队' }))
    fireEvent.click(await screen.findByRole('button', { name: '移出团队', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, 'DELETE', '/api/teams/t1/members/u2')).toHaveLength(1))
  })

  it('teamRemovedGoesToChats: the team being viewed is removed', async () => {
    const { state, handler } = backend({ teams: [team()], channels: [general], members: [member('u1')] })
    const { router, client } = renderAt('/t/t1/c/c1', handler)

    expect(await screen.findByRole('button', { name: /^IT/ })).toBeInTheDocument()
    state.teams = []
    act(() =>
      handle(client, 'u1', { type: 'team.removed', conversationId: null, seq: null, occurredAt: '2026-12-05T08:00:00Z', data: { teamId: 't1' } }),
    )

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^IT/ })).not.toBeInTheDocument())
  })

  it('globalSearchOpensHit: chat hits open the chat, channel hits open the channel', async () => {
    const hit = (patch: Partial<SearchHit>): SearchHit => ({
      messageId: 'm1',
      conversationId: 'd1',
      teamId: null,
      seq: 3,
      senderId: 'u2',
      body: 'hello there',
      fileName: null,
      createdAt: '2026-12-05T08:00:00Z',
      ...patch,
    })
    const { handler } = backend({
      teams: [team()],
      chats: [conversation({ id: 'd1' })],
      channels: [general],
      members: [member('u1'), member('u2')],
      hits: [hit({}), hit({ messageId: 'm2', conversationId: 'c1', teamId: 't1', seq: 9 })],
    })
    const { fetchMock } = renderAt('/search?q=hello', handler)

    const links = await screen.findAllByRole('link', { name: /hello/ })
    const hrefs = links.map((l) => l.getAttribute('href'))
    expect(hrefs).toContain('/chat/c/d1?m=m1&seq=3')
    expect(hrefs).toContain('/t/t1/c/c1?m=m2&seq=9')
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/search?q=hello'))).toBe(true)
  })

  it('the search page lists matching colleagues; clicking one opens a chat with them', async () => {
    const { handler } = backend()
    const { fetchMock, router } = renderAt(`/search?q=${encodeURIComponent('李')}`, (url, init) => {
      if (url === '/api/chats' && init?.method === 'POST') {
        return { status: 201, body: conversation({ id: 'c9', memberIds: ['u1', 'u3'] }) }
      }
      return handler(url, init)
    })

    const people = await screen.findByRole('region', { name: '同事' })
    const li = within(people).getByRole('button', { name: /李娜/ })
    expect(li).toHaveTextContent('li@kunzz.example')
    expect(within(people).queryByRole('button', { name: /王芳/ })).not.toBeInTheDocument()
    fireEvent.click(li)

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/c9'))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/chats')[0])).toEqual({ userIds: ['u3'] })
  })

  it('the search page searches while typing, without a search button', async () => {
    const { handler } = backend()
    const { router } = renderAt('/search', handler)

    const box = await screen.findByRole('searchbox', { name: '搜索同事、消息和文件名' })
    expect(screen.queryByRole('button', { name: '搜索' })).not.toBeInTheDocument()
    fireEvent.change(box, { target: { value: '李 ' } })

    // 停一下就搜，地址跟着变；词尾正在打的空格留在框里
    expect(await screen.findByRole('region', { name: '同事' })).toHaveTextContent('李娜')
    expect(new URLSearchParams(router.state.location.search).get('q')).toBe('李')
    expect(box).toHaveValue('李 ')

    // 清空了回到没搜的样子
    fireEvent.change(box, { target: { value: '' } })
    await waitFor(() => expect(router.state.location.search).toBe(''))
    // 地址先变，结果区下一次渲染才收起：要等，不能马上查
    await waitFor(() => expect(screen.queryByRole('region', { name: '同事' })).not.toBeInTheDocument())
  })

  it('the search page shows no colleague group when nobody matches', async () => {
    const { handler } = backend()
    renderAt('/search?q=hello', handler)

    expect(await screen.findByRole('heading', { name: '消息和文件' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('没有找到'))
    expect(screen.queryByRole('region', { name: '同事' })).not.toBeInTheDocument()
  })

  it('the old team search address goes to the global search', async () => {
    const { handler } = backend({ teams: [team()] })
    const { router } = renderAt('/t/t1/search?q=hi', handler)

    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
    expect(router.state.location.search).toBe('?q=hi')
  })

  it('the rail is a column of apps: chats, teams, calendar, activity, files, settings at the bottom, no tile per team', async () => {
    const { handler } = backend({ teams: [team()] })
    renderAt('/chat', handler)

    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '团队' })
    const links = within(rail).getAllByRole('link')
    // 2026-12 改版：顺序是聊天、团队、日历、动态，最下面「设置」；搜索和头像在顶栏，「新聊天」在聊天列表标题旁边
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/chat', '/teams', '/calendar', '/activity', '/files', '/settings'])
    expect(within(rail).getByRole('link', { name: '聊天' })).toHaveAttribute('aria-current', 'page')
    expect(within(rail).getByRole('link', { name: '团队' })).not.toHaveAttribute('aria-current')
    expect(within(rail).getByRole('link', { name: '日历' })).not.toHaveAttribute('aria-current')
    expect(within(rail).queryByRole('link', { name: 'IT' })).not.toBeInTheDocument()
    expect(within(rail).queryByRole('link', { name: '管理团队' })).not.toBeInTheDocument()
    expect(screen.queryByText('创建团队')).not.toBeInTheDocument()
  })

  it('the teams app is current on /teams and /t/*, and shows every team in the sidebar', async () => {
    const { handler } = backend({ teams: [team()], channels: [general] })
    renderAt('/t/t1/c/c1', handler)

    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    expect(await within(rail).findByRole('link', { name: '团队' })).toHaveAttribute('aria-current', 'page')
    expect(within(rail).getByRole('link', { name: '聊天' })).not.toHaveAttribute('aria-current')
    // 当前团队是选中的那个
    expect(await screen.findByRole('button', { name: /^IT/, pressed: true })).toBeInTheDocument()
  })
})

describe('group names', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  const systemMessage = (name: string | null, id: string, seq: number) => ({
    id,
    conversationId: 'g1',
    seq,
    updatedSeq: seq,
    senderId: 'u2',
    clientMsgId: `s${seq}`,
    body: '',
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-07T08:00:00Z',
    systemEvent: { type: 'renamed', name },
  })
  const group = conversation({ id: 'g1', type: 'group', name: '项目组', memberIds: ['u1', 'u2', 'u3'] })

  const withMessages = (handler: ReturnType<typeof backend>['handler']) => (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/conversations/g1/messages')) {
      const messages = [systemMessage('项目组', 'm1', 1), systemMessage(null, 'm2', 2)]
      return { status: 200, body: { messages, hasMore: false, syncSeq: 2 } }
    }
    return handler(url, init)
  }

  it('groupTitle: a named group shows its name, clearing it goes back to the member names', async () => {
    const { handler, state } = backend({ chats: [group] })
    const { client, router } = renderAt('/chat', handler)

    // 电脑上 /chat 会自动打开最近的聊天，之后标题、开头介绍、输入框说明里也有群名。
    // 先等它打开再看，免得慢的时候有时一处、有时四处；名字只在左边列表那一行里找
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/g1'))
    const list = await screen.findByRole('complementary', { name: '聊天' })
    expect(await within(list).findByText('项目组')).toBeInTheDocument()
    expect(screen.queryByText(/王芳/)).not.toBeInTheDocument()

    // 服务器上也清掉了：之后再拉列表（比如刚打开时的补拉）不会把旧群名带回来
    state.chats = state.chats.map((c) => (c.id === 'g1' ? { ...c, name: null } : c))
    act(() =>
      handle(client, 'u1', {
        type: 'conversation.renamed',
        conversationId: 'g1',
        seq: null,
        occurredAt: '2026-12-07T08:01:00Z',
        data: { name: null },
      }),
    )
    expect(await within(list).findByText('王芳、李娜')).toBeInTheDocument()
    expect(screen.queryByText('项目组')).not.toBeInTheDocument()
  })

  it('renameSystemMessage: shows a centered line without any message actions', async () => {
    const { handler } = backend({ chats: [group] })
    renderAt('/chat/c/g1', withMessages(handler))

    expect(await screen.findByText('王芳 把群名改成了 项目组')).toBeInTheDocument()
    expect(screen.getByText('王芳 清除了群名')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '回复' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '表情' })).not.toBeInTheDocument()
  })

  it('renameSystemMessage in English', async () => {
    await i18n.changeLanguage('en')
    const { handler } = backend({ chats: [group], me: me({ locale: 'en' }) })
    renderAt('/chat/c/g1', withMessages(handler))

    expect(await screen.findByText('王芳 renamed the group to 项目组')).toBeInTheDocument()
    expect(screen.getByText('王芳 cleared the group name')).toBeInTheDocument()
  })

  it('groupMemberLines: who pulled whom into the group, and who left (looked up by id)', async () => {
    const zhao = { id: 'u4', displayName: '赵六', email: 'zhao@kunzz.example', avatarUrl: null, active: true }
    const { handler } = backend({ chats: [group], people: [...people, zhao] })
    renderAt('/chat/c/g1', (url, init) => {
      if (url.startsWith('/api/conversations/g1/messages')) {
        const messages = [
          { ...systemMessage(null, 'm1', 1), senderId: 'u1', systemEvent: { type: 'group_members_added', name: null, userIds: ['u2', 'u3'] } },
          { ...systemMessage(null, 'm2', 2), senderId: 'u4', systemEvent: { type: 'group_member_left', name: null } },
        ]
        return { status: 200, body: { messages, hasMore: false, syncSeq: 2 } }
      }
      return handler(url, init)
    })

    expect(await screen.findByText('你 把 王芳和李娜 拉进了群')).toBeInTheDocument()
    expect(await screen.findByText('赵六 退出了群')).toBeInTheDocument()
  })

  it('groupRoleLines: removing, owner and admin changes, and locking read as sentences', async () => {
    const zhao = { id: 'u4', displayName: '赵六', email: 'zhao@kunzz.example', avatarUrl: null, active: true }
    const { handler } = backend({ chats: [group], people: [...people, zhao] })
    const line = (seq: number, systemEvent: object) => ({ ...systemMessage(null, `m${seq}`, seq), senderId: 'u2', systemEvent })
    renderAt('/chat/c/g1', (url, init) => {
      if (url.startsWith('/api/conversations/g1/messages')) {
        const messages = [
          line(1, { type: 'group_member_removed', name: null, userId: 'u4' }),
          line(2, { type: 'group_owner_changed', name: null, userId: 'u3' }),
          line(3, { type: 'group_admin_added', name: null, userId: 'u1' }),
          line(4, { type: 'group_admin_removed', name: null, userId: 'u3' }),
          line(5, { type: 'group_locked', name: null }),
          line(6, { type: 'group_unlocked', name: null }),
        ]
        return { status: 200, body: { messages, hasMore: false, syncSeq: 6 } }
      }
      return handler(url, init)
    })

    expect(await screen.findByText('王芳 把 赵六 移出了群')).toBeInTheDocument()
    expect(screen.getByText('王芳 把群主转给了 李娜')).toBeInTheDocument()
    expect(screen.getByText('王芳 把 你 设为管理员')).toBeInTheDocument()
    expect(screen.getByText('王芳 取消了 李娜 的管理员')).toBeInTheDocument()
    expect(screen.getByText('王芳 设置了只有群主和管理员能改群名、群图标和拉人')).toBeInTheDocument()
    expect(screen.getByText('王芳 设置了所有人都能改群名、群图标和拉人')).toBeInTheDocument()
  })
})
