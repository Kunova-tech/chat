import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { seenText } from '../test/emojiText'
import { renderAt } from '../test/render'
import { useRecentEmoji } from './recentEmoji'

// jsdom 没有 showModal：补一个（加 open、关的时候发 close 事件）
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

const channel = (patch: Partial<Conversation> = {}): Conversation => ({
  id: 'c1',
  teamId: 't1',
  type: 'channel',
  name: '运维',
  topic: null,
  isPrivate: true,
  isDefault: false,
  createdBy: 'u1',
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

function backend(conversation: Conversation, teamRole: 'admin' | 'member' = 'member', topics: Conversation[] = []) {
  return (url: string, init?: RequestInit) => {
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
    if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'IT', role: teamRole, memberCount: 2 }] }
    if (url.startsWith('/api/teams/t1/conversations')) return { status: 200, body: [conversation, ...topics] }
    if (url.startsWith('/api/teams/t1/members')) {
      return {
        status: 200,
        body: [
          { userId: 'u1', displayName: 'Ana', email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z', avatarUrl: null },
          { userId: 'u2', displayName: '王芳', email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z', avatarUrl: null },
          { userId: 'u3', displayName: '李娜', email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z', avatarUrl: null },
        ],
      }
    }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/conversations/c1/owner' && method === 'PUT') {
      return { status: 200, body: { ...conversation, createdBy: JSON.parse(init!.body as string).userId } }
    }
    if (url === '/api/conversations/c1/pin' && method === 'PUT') {
      return { status: 200, body: { ...conversation, pinned: JSON.parse(init!.body as string).pinned } }
    }
    if (url === '/api/conversations/c1/notifications' && method === 'PUT') {
      return { status: 200, body: { ...conversation, notifyLevel: JSON.parse(init!.body as string).level } }
    }
    if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    if (url === '/api/conversations/c1/members/u2' && method === 'DELETE') return { status: 204 }
    if (url === '/api/conversations/c1/members' && method === 'POST') {
      const { userIds } = JSON.parse(init!.body as string) as { userIds: string[] }
      return { status: 200, body: { ...conversation, memberIds: [...conversation.memberIds, ...userIds] } }
    }
    // 全公司的同事（负责人加人时列出来）：赵六不在团队里
    if (url.startsWith('/api/users?')) {
      const person = (id: string, displayName: string) => ({ id, displayName, avatarUrl: null, active: true })
      return { status: 200, body: [person('u1', 'Ana'), person('u2', '王芳'), person('u3', '李娜'), person('u9', '赵六')] }
    }
    if (url === '/api/conversations/c1' && method === 'DELETE') return { status: 204 }
    if (url === '/api/conversations/c1' && method === 'PATCH') {
      const { icon } = JSON.parse(init!.body as string) as { icon?: string | null }
      return { status: 200, body: { ...conversation, topicIcon: icon ?? null } }
    }
    if (url === '/api/conversations/c1/icon' && method === 'DELETE') return { status: 204 }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const puts = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], path: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => String(url) === path && (init as RequestInit | undefined)?.method === 'PUT')
    .map(([, init]) => JSON.parse((init as RequestInit).body as string))

/** 像真的鼠标点：焦点先到按钮上，再点（fireEvent.click 本身不挪焦点） */
const press = (el: HTMLElement) => {
  el.focus()
  fireEvent.click(el)
}

describe('conversation header on the phone', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
  })
  afterEach(() => vi.unstubAllGlobals())

  /** 手机上点头部的 ⋯：打开整页的频道资料（像 Telegram） */
  async function openProfile() {
    const more = await screen.findByRole('button', { name: '更多操作' })
    fireEvent.click(more)
    await screen.findByRole('heading', { name: '频道资料' })
  }
  /** 资料页名字下面那排按钮：置顶、离开、删除…（以前藏在资料页右上角的 ⋯ 里） */
  async function openProfileSheet() {
    await openProfile()
    // 常用的一行（置顶…）和下面红字的一张卡片（退出、删除）都在资料页上
    return document.querySelector<HTMLElement>('.channel-profile')!
  }

  // 话题按钮角上的紫色数字只给未读；以前显示话题有几个，用户以为有新消息
  it('phoneHeader: the topics button shows a badge only for unread topic messages', async () => {
    stubViewport(true)
    const topic = (id: string, unreadCount: number) => channel({ id, name: id, parentId: 'c1', unreadCount, lastSeq: unreadCount })
    renderAt('/t/t1/c/c1', backend(channel(), 'member', [topic('t-a', 0), topic('t-b', 0)]))
    const quiet = await screen.findByRole('button', { name: '话题（2 个）' })
    expect(quiet).toHaveTextContent('')
    cleanup()

    renderAt('/t/t1/c/c1', backend(channel(), 'member', [topic('t-a', 3), topic('t-b', 1)]))
    const busy = await screen.findByRole('button', { name: '话题（2 个，4 条未读）' })
    expect(busy).toHaveTextContent('4')
  })

  it('phoneHeader: keeps the meeting button (icon only) and one more-button, which opens the channel info page', async () => {
    stubViewport(true)
    renderAt('/t/t1/c/c1', backend(channel()))

    const more = await screen.findByRole('button', { name: '更多操作' })
    const head = more.closest('header')!
    expect(within(head).getByRole('button', { name: '开会' })).toHaveTextContent('')
    expect(within(head).queryByRole('button', { name: '置顶这个会话' })).not.toBeInTheDocument()
    expect(within(head).queryByRole('button', { name: '添加成员' })).not.toBeInTheDocument()
    expect(within(head).queryByRole('button', { name: '退出' })).not.toBeInTheDocument()
    expect(within(head).queryByRole('button', { name: /通知设置/ })).not.toBeInTheDocument()
    // 成员数在资料页里，头部不再占一个位置；头部下面也没有「聊天 / 文件 / 置顶」那一排了
    expect(within(head).queryByRole('button', { name: /频道成员/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: '置顶' })).not.toBeInTheDocument()
    // 点标题还是能打开频道信息
    expect(within(head).getByRole('button', { name: '运维' })).toBeInTheDocument()

    await openProfile()
    expect(screen.getByText('运维')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /通知.*所有消息/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /成员.*2/ })).toBeInTheDocument()
    for (const name of ['媒体', '文件', '链接']) expect(screen.getByRole('tab', { name })).toBeInTheDocument()
    // 置顶消息不在资料页里，在聊天顶部的置顶横幅右边打开（像 Telegram）
    expect(screen.queryByRole('tab', { name: '置顶' })).not.toBeInTheDocument()
    // 返回回到聊天
    fireEvent.click(screen.getByRole('link', { name: '返回' }))
    expect(await screen.findByPlaceholderText('发消息到 #运维')).toBeInTheDocument()
  })

  it('phoneHeader: the info page buttons have pin and leave; notifications and members are on the page itself', async () => {
    stubViewport(true)
    renderAt('/t/t1/c/c1', backend(channel()))

    const sheet = await openProfileSheet()
    expect(within(sheet).getByRole('button', { name: '置顶' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: '退出' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: '管理频道' })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: '所有消息' })).not.toBeInTheDocument()
  })

  it('phoneHeader: the default channel has no add or leave in the menu', async () => {
    stubViewport(true)
    renderAt('/t/t1/c/c1', backend(channel({ isDefault: true, isPrivate: false, createdBy: 'u2' })))

    const sheet = await openProfileSheet()
    expect(within(sheet).getByRole('button', { name: '置顶' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: '添加成员' })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: '退出' })).not.toBeInTheDocument()
  })

  it('phoneHeader: pinning from the menu calls the pin API and closes it', async () => {
    stubViewport(true)
    const { fetchMock } = renderAt('/t/t1/c/c1', backend(channel()))

    const sheet = await openProfileSheet()
    fireEvent.click(within(sheet).getByRole('button', { name: '置顶' }))
    await waitFor(() => expect(puts(fetchMock, '/api/conversations/c1/pin')).toEqual([{ pinned: true }]))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '更多操作' })).not.toBeInTheDocument())
  })

  it('phoneHeader: choosing a notification level on the info page calls the notification API', async () => {
    stubViewport(true)
    const { fetchMock } = renderAt('/t/t1/c/c1', backend(channel()))

    await openProfile()
    fireEvent.click(screen.getByRole('button', { name: /通知.*所有消息/ }))
    const sheet = await screen.findByRole('dialog', { name: '通知' })
    expect(within(sheet).getByRole('button', { name: '所有消息' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(sheet).getByRole('button', { name: '不提醒' }))
    await waitFor(() => expect(puts(fetchMock, '/api/conversations/c1/notifications')).toEqual([{ level: 'none' }]))
  })

  it('phoneHeader: leave on the info page opens the same confirm dialog', async () => {
    stubViewport(true)
    renderAt('/t/t1/c/c1', backend(channel()))

    const sheet = await openProfileSheet()
    fireEvent.click(within(sheet).getByRole('button', { name: '退出' }))
    const confirm = await screen.findByRole('dialog', { name: /退出/ })
    expect(within(confirm).getByRole('button', { name: '退出' })).toBeInTheDocument()
  })

  // 像 Telegram：置顶页从聊天顶部的置顶横幅进来，整屏，头部是「×  N 条置顶消息」，× 回到聊天
  it('phoneHeader: the pinned banner opens the pinned page, and × goes back to the chat', async () => {
    stubViewport(true)
    const pinned = { messageId: 'p1', seq: 1, senderId: 'u2', excerpt: '周五评审', createdAt: '2026-12-07T09:00:00Z', pinnedBy: 'u1' }
    const base = backend(channel())
    renderAt('/t/t1/c/c1', (url: string, init?: RequestInit) =>
      url === '/api/conversations/c1' && (init?.method ?? 'GET') === 'GET'
        ? { status: 200, body: { ...channel(), pinnedMessages: [pinned] } }
        : base(url, init),
    )

    fireEvent.click(await screen.findByRole('button', { name: '全部置顶消息' }))
    expect(await screen.findByRole('heading', { name: '1 条置顶消息' })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('发消息到 #运维')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '关闭' }))
    expect(await screen.findByPlaceholderText('发消息到 #运维')).toBeInTheDocument()
  })

  it('phoneHeader: the composer hint line is hidden on the phone', async () => {
    stubViewport(true)
    renderAt('/t/t1/c/c1', backend(channel()))

    await screen.findByRole('button', { name: '更多操作' })
    await screen.findByPlaceholderText('发消息到 #运维')
    expect(screen.queryByText(/回车发送/)).not.toBeInTheDocument()
  })

  it('desktopHeader: same as the phone, meeting (icon only) and one more-button, the rest is in the dropdown', async () => {
    stubViewport(false)
    renderAt('/t/t1/c/c1', backend(channel()))

    const more = await screen.findByRole('button', { name: '更多操作' })
    const head = more.closest('header')!
    expect(within(head).getByRole('button', { name: '开会' })).toHaveTextContent('')
    for (const name of ['置顶这个会话', '添加成员', '退出', /通知设置/]) {
      expect(within(head).queryByRole('button', { name: name })).not.toBeInTheDocument()
    }
    expect(more).toHaveAttribute('aria-haspopup', 'menu')
    expect(screen.getByText('回车发送，Shift + 回车换行，输入 @ 提到某人')).toBeInTheDocument()

    fireEvent.click(more)
    const menu = await screen.findByRole('menu', { name: '更多操作' })
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(within(menu).getByRole('menuitem', { name: '置顶这个会话' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: '管理频道' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: '退出' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitemradio', { name: '所有消息' })).toHaveAttribute('aria-checked', 'true')
    expect(within(menu).getByRole('menuitemradio', { name: '只有 @我 的' })).toHaveAttribute('aria-checked', 'false')
    expect(within(menu).getByRole('menuitemradio', { name: '不提醒' })).toHaveAttribute('aria-checked', 'false')
  })

  it('desktopHeader: pinning from the dropdown calls the pin API and closes the menu', async () => {
    stubViewport(false)
    const { fetchMock } = renderAt('/t/t1/c/c1', backend(channel()))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '置顶这个会话' }))
    await waitFor(() => expect(puts(fetchMock, '/api/conversations/c1/pin')).toEqual([{ pinned: true }]))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('desktopHeader: choosing a notification level from the dropdown calls the notification API', async () => {
    stubViewport(false)
    const { fetchMock } = renderAt('/t/t1/c/c1', backend(channel()))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitemradio', { name: '不提醒' }))
    await waitFor(() => expect(puts(fetchMock, '/api/conversations/c1/notifications')).toEqual([{ level: 'none' }]))
  })

  it('desktopHeader: the default channel has no add or leave in the dropdown', async () => {
    stubViewport(false)
    renderAt('/t/t1/c/c1', backend(channel({ isDefault: true, isPrivate: false, createdBy: 'u2' })))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '置顶这个会话' })).toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '添加成员' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '退出' })).not.toBeInTheDocument()
  })

  it('desktopHeader: Esc closes the dropdown and focus goes back to the more-button', async () => {
    stubViewport(false)
    renderAt('/t/t1/c/c1', backend(channel()))

    const more = await screen.findByRole('button', { name: '更多操作' })
    fireEvent.click(more)
    const menu = await screen.findByRole('menu')
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(more).toHaveFocus()
  })

  it('channelMenu: a member of a standard channel only sees the members, not add, leave, edit or delete', async () => {
    stubViewport(false)
    renderAt('/t/t1/c/c1', backend(channel({ isPrivate: false, createdBy: 'u2' })))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '频道成员' })).toBeInTheDocument()
    for (const name of ['管理频道', '添加成员', '退出', '修改频道', '删除频道']) {
      expect(within(menu).queryByRole('menuitem', { name })).not.toBeInTheDocument()
    }
    // 「频道成员」去管理频道页（整页）：成员只能看，设置也只能看
    fireEvent.click(within(menu).getByRole('menuitem', { name: '频道成员' }))
    expect(await screen.findByRole('heading', { level: 1, name: '「运维」频道' })).toBeInTheDocument()
    const members = screen.getByRole('region', { name: '成员（2）' })
    expect(within(members).getByText(/标准频道，团队全员都在里面/)).toBeInTheDocument()
    expect(within(members).queryByRole('button', { name: /移出频道/ })).not.toBeInTheDocument()
    expect(within(members).queryByRole('button', { name: '添加成员' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: '设置' })).queryByRole('button', { name: '保存' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除频道' })).not.toBeInTheDocument()
    // 图标只能看，不能换
    expect(screen.queryByRole('button', { name: '频道图标' })).not.toBeInTheDocument()
  })

  it('channelIcon: the creator picks an emoji from the big icon on the manage page, and removes the picture', async () => {
    stubViewport(false)
    useRecentEmoji.setState({ list: ['🎉', '❤️'] })
    const { fetchMock } = renderAt('/t/t1/c/c1/info', backend(channel({ iconUrl: '/api/chats/c1/icon/abc' })))

    // 有图片时显示图片
    const hero = await screen.findByRole('button', { name: '频道图标' })
    expect(hero.querySelector('img.channel-pic')).toHaveAttribute('src', '/api/chats/c1/icon/abc')
    fireEvent.click(hero)
    const menu = await screen.findByRole('menu', { name: '频道图标' })
    for (const name of ['选表情', '上传图片', '移除图片']) {
      expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument()
    }
    fireEvent.click(within(menu).getByRole('menuitem', { name: '选表情' }))
    const dialog = await screen.findByRole('dialog', { name: '选表情' })
    fireEvent.click(within(within(dialog).getByRole('region', { name: '最近用过' })).getByRole('button', { name: '❤️' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/conversations/c1' && init?.method === 'PATCH' && init.body === JSON.stringify({ icon: '❤️' }),
        ),
      ).toBe(true),
    )

    // 移除图片：退回表情
    fireEvent.click(screen.getByRole('button', { name: '频道图标' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '移除图片' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/conversations/c1/icon' && init?.method === 'DELETE')).toBe(true),
    )
    await waitFor(() => expect(screen.getByRole('button', { name: '频道图标' }).querySelector('img.channel-pic')).toBeNull())
    expect(seenText(screen.getByRole('button', { name: '频道图标' }))).toBe('❤️')
  })

  it('channelInfo: the owner hands the channel to another member and stops managing it', async () => {
    stubViewport(false)
    const { fetchMock } = renderAt('/t/t1/c/c1/info', backend(channel()))
    const members = () => screen.getByRole('region', { name: /^成员（/ })
    expect(await screen.findByRole('heading', { level: 1, name: '管理「运维」' })).toBeInTheDocument()
    // 自己那一行没有「转让」
    expect(within(members()).queryByRole('button', { name: '把频道主转给 Ana' })).not.toBeInTheDocument()
    fireEvent.click(await within(members()).findByRole('button', { name: '把频道主转给 王芳' }))
    const dialog = await screen.findByRole('dialog', { name: '把频道主转给 王芳？' })
    fireEvent.click(within(dialog).getByRole('button', { name: '转让' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/conversations/c1/owner' && init?.method === 'PUT' && init.body === JSON.stringify({ userId: 'u2' }),
        ),
      ).toBe(true),
    )
    // 转完自己是普通成员：页面变成只能看，转让、移除、删除频道都没了
    expect(await screen.findByRole('heading', { level: 1, name: '「运维」频道' })).toBeInTheDocument()
    expect(within(members()).queryByRole('button', { name: /把频道主转给/ })).not.toBeInTheDocument()
    expect(within(members()).queryByRole('button', { name: /移出频道/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除频道' })).not.toBeInTheDocument()
  })

  it('channelMenu: the creator of a private channel edits, deletes and removes people', async () => {
    stubViewport(false)
    const { fetchMock, router } = renderAt('/t/t1/c/c1', backend(channel()))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    const menu = await screen.findByRole('menu')
    // 频道成员、修改频道、添加成员合成一项「管理频道」
    for (const name of ['管理频道', '退出', '删除频道']) {
      expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument()
    }
    for (const name of ['频道成员', '修改频道', '添加成员']) {
      expect(within(menu).queryByRole('menuitem', { name })).not.toBeInTheDocument()
    }

    // 管理频道页（整页）：成员能加人、移人，设置能改名字，最下面能删频道
    fireEvent.click(within(menu).getByRole('menuitem', { name: '管理频道' }))
    expect(await screen.findByRole('heading', { level: 1, name: '管理「运维」' })).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1/c/c1/info'))
    const members = () => screen.getByRole('region', { name: /^成员（/ })
    expect(within(members()).getByText('频道主')).toBeInTheDocument()
    // 下面「添加成员」直接列出团队里还不在频道的人（李娜），点「添加」就进了成员名单
    expect(within(members()).queryByRole('button', { name: '添加成员' })).not.toBeInTheDocument()
    const add = screen.getByRole('region', { name: '添加成员' })
    const search = within(add).getByRole('searchbox', { name: '搜索名字' })
    fireEvent.change(search, { target: { value: '李' } })
    press(await within(add).findByRole('button', { name: '把 李娜 加进频道' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/conversations/c1/members' && init?.method === 'POST' && init.body === JSON.stringify({ userIds: ['u3'] }),
        ),
      ).toBe(true),
    )
    expect(await screen.findByRole('region', { name: '成员（3）' })).toBeInTheDocument()
    await waitFor(() => expect(within(add).queryByRole('button', { name: '把 李娜 加进频道' })).not.toBeInTheDocument())
    // 加好了：搜索词清掉，光标回到搜索框
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(within(add).getByText('没有可以添加的人了。')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: '设置' })).getByLabelText('频道名')).toHaveValue('运维')
    fireEvent.click(within(members()).getByRole('button', { name: '把 王芳 移出频道' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/conversations/c1/members/u2' && init?.method === 'DELETE')).toBe(true),
    )
    await waitFor(() => expect(within(members()).queryByRole('button', { name: '把 王芳 移出频道' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: '删除频道' })).toBeInTheDocument()
    // 左上角返回回到频道
    fireEvent.click(screen.getByRole('link', { name: '返回' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1/c/c1'))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '删除频道' }))
    const confirm = await screen.findByRole('dialog', { name: '删除「运维」？' })
    fireEvent.click(within(confirm).getByRole('button', { name: '删除频道' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/conversations/c1' && init?.method === 'DELETE')).toBe(true),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1'))
  })

  it('channelMenu: in a channel someone else created, a leader is an ordinary member', async () => {
    stubViewport(false)
    renderAt('/t/t1/c/c1', backend(channel({ createdBy: 'u2' }), 'admin'))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '频道成员' })).toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '管理频道' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '删除频道' })).not.toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '频道成员' }))
    expect(await screen.findByRole('heading', { level: 1, name: '「运维」频道' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '添加成员' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /移出频道/ })).not.toBeInTheDocument()
  })

  it('channelMenu: a leader takes over when the creator has left the channel', async () => {
    stubViewport(false)
    renderAt('/t/t1/c/c1', backend(channel({ createdBy: 'u9' }), 'admin'))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '管理频道' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: '删除频道' })).toBeInTheDocument()
  })

  it('channelMenu: in the default channel a leader adds team members back and removing only leaves the channel', async () => {
    stubViewport(false)
    const { fetchMock } = renderAt('/t/t1/c/c1', backend(channel({ isPrivate: false, isDefault: true, name: '综合', createdBy: 'u2' }), 'admin'))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '管理频道' })).toBeInTheDocument()
    // 默认频道退不了、删不了
    expect(within(menu).queryByRole('menuitem', { name: '退出' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '删除频道' })).not.toBeInTheDocument()

    fireEvent.click(within(menu).getByRole('menuitem', { name: '管理频道' }))
    expect(await screen.findByRole('heading', { level: 1, name: '管理「综合」' })).toBeInTheDocument()
    expect(screen.getByText(/在这里移除只是移出这个频道，人还在团队里/)).toBeInTheDocument()
    // 「添加成员」只列团队里还不在这个频道的人（李娜）；团队外的同事（赵六）搜也不列
    const add = screen.getByRole('region', { name: '添加成员' })
    expect(await within(add).findByRole('button', { name: '把 李娜 加进频道' })).toBeInTheDocument()
    fireEvent.change(within(add).getByRole('searchbox'), { target: { value: '赵' } })
    expect(within(add).queryByText('赵六')).not.toBeInTheDocument()
    // 默认频道删不了：页面最下面没有「删除频道」
    expect(screen.queryByRole('button', { name: '删除频道' })).not.toBeInTheDocument()
    // 移除只移出频道：不用确认，直接移
    fireEvent.click(screen.getByRole('button', { name: '把 王芳 移出频道' }))
    expect(screen.queryByRole('dialog', { name: /移出「IT」/ })).not.toBeInTheDocument()
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/conversations/c1/members/u2' && init?.method === 'DELETE')).toBe(true),
    )
  })

  it('desktopHeader: leave in the dropdown opens the confirm dialog', async () => {
    stubViewport(false)
    renderAt('/t/t1/c/c1', backend(channel()))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '退出' }))
    expect(await screen.findByRole('dialog', { name: /退出/ })).toBeInTheDocument()
  })
})
