import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityItem } from '../api/activity'
import type { Conversation, Me } from '../api/types'
import { useMessageStore } from '../chat/messageStore'
import { handle } from '../chat/realtime'
import { useReplyDraft } from '../chat/replyDraft'
import i18n from '../i18n'
import { seenText } from '../test/emojiText'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 动态：列表（每种事件一句话）、筛选、点了标已读并打开、全部已读、WebSocket 新条目和已读、竖栏和手机底栏的未读数

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
}

const wang = { id: 'u2', displayName: '王芳', avatarUrl: null }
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

const item = (patch: Partial<ActivityItem> & { id: string }): ActivityItem => ({
  kind: 'mention',
  createdAt: new Date().toISOString(),
  read: false,
  actor: wang,
  conversation: null,
  message: null,
  emoji: null,
  event: null,
  team: null,
  ...patch,
})

const mention = item({
  id: 'a1',
  kind: 'mention',
  conversation: { id: 'c1', type: 'channel', name: '常规', teamId: 't1' },
  message: { id: 'm1', seq: 7, preview: '看一下设计稿', deleted: false, attachmentCount: 0 },
})
const reply = item({
  id: 'a2',
  kind: 'reply',
  read: true,
  conversation: { id: 'd1', type: 'dm', name: null, teamId: null },
  message: { id: 'm2', seq: 3, preview: '同意', deleted: false, attachmentCount: 0 },
})
const reaction = item({
  id: 'a3',
  kind: 'reaction',
  emoji: '👍',
  conversation: { id: 'd1', type: 'dm', name: null, teamId: null },
  message: { id: 'm3', seq: 2, preview: '', deleted: true, attachmentCount: 0 },
})
const invite = item({
  id: 'a4',
  kind: 'calendar_invite',
  event: { id: 'e1', title: '周会', startsAt: '2030-12-09T02:00:00Z', allDay: false },
})
const added = item({ id: 'a5', kind: 'team_added', actor: null, team: { id: 't1', name: '研发部' } })

function backend(items: ActivityItem[], unread = items.filter((i) => !i.read).length) {
  const state = { reads: [] as string[], readAll: 0, urls: [] as string[] }
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: 'x' } }
    if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: '研发部', role: 'member', memberCount: 2 }] }
    if (url === '/api/chats') {
      return { status: 200, body: [conversation({ id: 'd1' })] }
    }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/users') return { status: 200, body: [{ id: 'u2', displayName: '王芳', email: 'w@x', avatarUrl: null, active: true }] }
    if (/^\/api\/teams\/t1\/conversations/.test(url)) {
      return { status: 200, body: [conversation({ id: 'c1', teamId: 't1', type: 'channel', name: '常规', isDefault: true })] }
    }
    if (/^\/api\/teams\/t1\/members/.test(url)) return { status: 200, body: [] }
    if (url.startsWith('/api/conversations/') && url.includes('/messages')) {
      return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
    }
    if (u.pathname === '/api/activity/unread-count') return { status: 200, body: { count: unread } }
    if (u.pathname === '/api/activity' && method === 'GET') {
      state.urls.push(url)
      const filter = u.searchParams.get('filter')
      const shown = items.filter((i) => (filter === 'unread' ? !i.read : filter === 'mentions' ? i.kind === 'mention' : true))
      return { status: 200, body: { items: shown, nextCursor: null } }
    }
    const read = /^\/api\/activity\/([^/]+)\/read$/.exec(url)
    if (read && method === 'POST') {
      state.reads.push(read[1])
      return { status: 204 }
    }
    if (url === '/api/activity/read-all' && method === 'POST') {
      state.readAll += 1
      return { status: 204 }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { state, handler }
}

const railBadge = async () => {
  const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
  return within(rail).getByRole('link', { name: /^动态/ })
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  stubViewport(false)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('activity', () => {
  it('listsEveryKindAsOneSentenceWithTheMessageOpening', async () => {
    const { handler } = backend([mention, reply, reaction, invite, added])
    renderAt('/activity', handler)

    const list = await screen.findByRole('list', { name: '动态列表' })
    const rows = within(list).getAllByRole('link')
    expect(rows).toHaveLength(5)
    // 第一行「谁 在哪 做了什么」（2026-12 改版草图），下面一行是消息开头
    const line = (row: HTMLElement, cls: string) => row.querySelector(`.${cls}`)
    expect(line(rows[0], 'activity-who')).toHaveTextContent('王芳')
    expect(line(rows[0], 'activity-action')).toHaveTextContent('在 # 常规 提到了你')
    expect(line(rows[0], 'activity-headline')).toHaveTextContent('王芳 在 # 常规 提到了你')
    expect(line(rows[0], 'activity-detail')).toHaveTextContent('看一下设计稿')
    expect(line(rows[1], 'activity-action')).toHaveTextContent('回复了你')
    expect(rows[1]).toHaveTextContent('同意')
    expect(seenText(line(rows[2], 'activity-action'))).toContain('回应了你的消息 👍')
    expect(rows[2]).toHaveTextContent('这条消息已撤回')
    expect(line(rows[3], 'activity-action')).toHaveTextContent('邀请你参加「周会」')
    expect(line(rows[4], 'activity-who')).toHaveTextContent('研发部')
    expect(line(rows[4], 'activity-action')).toHaveTextContent('你被加进了这个团队')
    // 没读的加粗（is-unread）、有未读标记；读过的没有
    expect(rows[0]).toHaveClass('is-unread')
    expect(rows[1]).not.toHaveClass('is-unread')
    // 右边是时间：今天显示 HH:mm
    expect(rows[0]).toHaveTextContent(/\d{2}:\d{2}/)
  })

  it('repliesInPlaceToAMentionQuotingTheMessage', async () => {
    const { state, handler } = backend([mention, reaction])
    const posts: { url: string; body: { body: string; replyToId: string } }[] = []
    renderAt('/activity', (url, init) => {
      if (init?.method === 'POST' && url.endsWith('/messages')) {
        const body = JSON.parse(String(init.body))
        posts.push({ url, body })
        return { status: 201, body: { id: 'n1', seq: 8, updatedSeq: 8, conversationId: 'c1', senderId: 'u1', clientMsgId: body.clientMsgId,
          body: body.body, replyToId: 'm1', replyTo: null, mentionIds: [], mentionsAll: false, reactions: [], attachments: [],
          editedAt: null, deletedAt: null, createdAt: new Date().toISOString() } }
      }
      return handler(url, init)
    })

    // 撤回了的消息、表情那条没有回复按钮；@我 的那条有
    const buttons = await screen.findAllByRole('button', { name: '回复 王芳' })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0])
    const box = screen.getByRole('textbox', { name: '回复 王芳' })
    fireEvent.change(box, { target: { value: '马上看' } })
    fireEvent.submit(box.closest('form')!)

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].url).toBe('/api/conversations/c1/messages')
    expect(posts[0].body).toMatchObject({ body: '马上看', replyToId: 'm1' })
    expect(await screen.findByText('已回复')).toBeInTheDocument()
    // 回了就算看过了
    await waitFor(() => expect(state.reads).toContain('a1'))
  })

  it('hasNoQuickReplyOnAPhone', async () => {
    stubViewport(true)
    const { handler } = backend([mention, reply])
    renderAt('/activity', handler)
    const list = await screen.findByRole('list', { name: '动态列表' })
    expect(within(list).getAllByRole('link')).toHaveLength(2)
    expect(within(list).queryByRole('button', { name: '回复 王芳' })).toBeNull()
  })

  it('openingAnItemDoesNotStartAReply', async () => {
    const { handler } = backend([mention])
    renderAt('/activity', (url, init) => {
      if (url.startsWith('/api/conversations/c1/messages')) {
        const message = { id: 'm1', seq: 7, updatedSeq: 7, conversationId: 'c1', senderId: 'u2', clientMsgId: 'x1', body: '看一下设计稿',
          replyToId: null, replyTo: null, mentionIds: ['u1'], mentionsAll: false, reactions: [], attachments: [],
          editedAt: null, deletedAt: null, createdAt: new Date().toISOString(), systemEvent: null }
        return { status: 200, body: { messages: [message], hasMore: false, syncSeq: 7 } }
      }
      return handler(url, init)
    })
    const list = await screen.findByRole('list', { name: '动态列表' })
    fireEvent.click(within(list).getByRole('link'))

    // 那条消息拉下来了，但输入框是平常的样子，不带引用
    await waitFor(() => expect(useMessageStore.getState().byConversation.c1?.messages.some((m) => m.id === 'm1')).toBe(true))
    expect(await screen.findByRole('link', { name: '打开会话' })).toBeInTheDocument()
    expect(useReplyDraft.getState().byConversation.c1).toBeUndefined()
    expect(document.querySelector('.reply-bar')).toBeNull()
  })

  it('showsTheEmptyHintWhenThereIsNothing', async () => {
    const { handler } = backend([])
    renderAt('/activity', handler)
    expect(await screen.findByText('和你有关的事会出现在这里')).toBeInTheDocument()
  })

  // 2026-12 改版：筛选是「全部 / @我 N / 回应 / 日程邀请 / 团队」，每个都问服务器
  it('filtersAskTheServerForEachKind', async () => {
    const { handler, state } = backend([mention, reply, invite])
    renderAt('/activity', handler)
    await screen.findByRole('list', { name: '动态列表' })
    const filters = screen.getByRole('group', { name: '筛选动态' })
    expect(within(filters).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['全部', '未读', '@我', '回应', '日程邀请', '团队'])
    // @我 后面是没看的 @ 数
    expect(within(filters).getByRole('button', { name: '@我' })).toHaveTextContent('@我 1')

    fireEvent.click(screen.getByRole('button', { name: '未读' }))
    await waitFor(() => expect(state.urls.some((u) => u.includes('filter=unread'))).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: '日程邀请' }))
    await waitFor(() => expect(state.urls.some((u) => u.includes('filter=invites'))).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: '@我' }))
    await waitFor(() => expect(state.urls.some((u) => u.includes('filter=mentions'))).toBe(true))
    await waitFor(() => expect(within(screen.getByRole('list', { name: '动态列表' })).getAllByRole('link')).toHaveLength(1))
    expect(screen.getByRole('button', { name: '@我' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('clickingAnItemMarksItReadAndOpensTheMessage', async () => {
    const { handler, state } = backend([mention, invite])
    const { router } = renderAt('/activity', handler)
    const badge = await railBadge()
    await waitFor(() => expect(badge).toHaveTextContent('2'))

    // 会话页打开后会把地址里的 m、seq 去掉，所以边走边记
    const visited: string[] = []
    router.subscribe((state) => visited.push(state.location.pathname + state.location.search))
    fireEvent.click(await screen.findByRole('link', { name: /提到了你/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/activity/t/t1/c/c1'))
    expect(visited[0]).toBe('/activity/t/t1/c/c1?m=m1&seq=7')
    await waitFor(() => expect(state.reads).toEqual(['a1']))
    // 未读数从 2 变成 1，列表里这条不再加粗；左栏还在（右边是会话）
    await waitFor(() => expect(badge).toHaveTextContent('1'))
    expect(screen.getByRole('link', { name: /邀请你参加/ })).toHaveClass('is-unread')
    expect(screen.getByRole('link', { name: /提到了你/ })).not.toHaveClass('is-unread')
  })

  it('severalReactionsToOneMessageShowAsOneRowAndOpeningItReadsThemAll', async () => {
    const second = { ...reaction, id: 'a6', actor: { ...reaction.actor!, id: 'u9', displayName: '李娜' } }
    const { handler, state } = backend([reaction, second])
    renderAt('/activity', handler)
    const list = await screen.findByRole('list', { name: '动态列表' })
    const rows = within(list).getAllByRole('link')
    expect(rows).toHaveLength(1)
    expect(rows[0].querySelector('.activity-who')).toHaveTextContent('等 2 人')
    fireEvent.click(rows[0])
    await waitFor(() => expect([...state.reads].sort()).toEqual(['a3', 'a6']))
  })

  it('calendarInvitesOpenTheEventAndTeamsOpenTheTeam', async () => {
    const { handler } = backend([invite, added])
    const { router } = renderAt('/activity', handler)
    fireEvent.click(await screen.findByRole('link', { name: /邀请你参加/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/calendar'))
    expect(router.state.location.search).toBe('?event=e1')
  })

  it('markAllReadNextToTheTitleClearsTheBadge', async () => {
    const { handler, state } = backend([mention, invite])
    renderAt('/activity', handler)
    const badge = await railBadge()
    await waitFor(() => expect(badge).toHaveTextContent('2'))

    fireEvent.click(await screen.findByRole('button', { name: '全部标为已读' }))
    await waitFor(() => expect(state.readAll).toBe(1))
    await waitFor(() => expect(within(badge).queryByTestId('rail-badge')).not.toBeInTheDocument())
    expect(screen.getByRole('link', { name: /提到了你/ })).not.toHaveClass('is-unread')
  })

  it('aNewItemOverTheWebSocketPrependsAndBumpsTheUnreadCount', async () => {
    const { handler } = backend([reply], 0)
    const { client } = renderAt('/activity', handler)
    const badge = await railBadge()
    await screen.findByRole('list', { name: '动态列表' })
    expect(within(badge).queryByTestId('rail-badge')).not.toBeInTheDocument()

    act(() => {
      handle(client, 'u1', { type: 'activity.created', conversationId: null, seq: null, occurredAt: '', data: mention })
    })
    await waitFor(() => expect(badge).toHaveTextContent('1'))
    const rows = within(screen.getByRole('list', { name: '动态列表' })).getAllByRole('link')
    expect(rows[0]).toHaveTextContent('提到了你')
    expect(rows).toHaveLength(2)

    // 同一条又来一次（没读的换了内容）：不重复、不再加一
    act(() => {
      handle(client, 'u1', { type: 'activity.created', conversationId: null, seq: null, occurredAt: '', data: mention })
    })
    expect(within(screen.getByRole('list', { name: '动态列表' })).getAllByRole('link')).toHaveLength(2)
    expect(badge).toHaveTextContent('1')

    // 别的设备读了：列表标已读，未读数用服务器给的
    act(() => {
      handle(client, 'u1', { type: 'activity.read', conversationId: null, seq: null, occurredAt: '', data: { ids: ['a1'], unreadCount: 0 } })
    })
    await waitFor(() => expect(within(badge).queryByTestId('rail-badge')).not.toBeInTheDocument())
    expect(screen.getByRole('link', { name: /提到了你/ })).not.toHaveClass('is-unread')
  })

  it('theMobileTabBarOrdersLikeTheDesktopRailWithTheBadgeAndBackComesBack', async () => {
    stubViewport(true)
    const { handler } = backend([mention, invite])
    const { router } = renderAt('/activity', handler)
    const nav = await screen.findByRole('navigation', { name: '主导航' })
    // 「团队」等团队列表回来、知道在团队里才出现
    await within(nav).findByRole('link', { name: '团队' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((l) => l.textContent?.replace(/\d+/, ''))).toEqual(['聊天', '团队', '日历', '动态', '更多'])
    await waitFor(() => expect(within(nav).getByRole('link', { name: '动态 条未读' })).toHaveTextContent('2'))
    expect(within(nav).getByRole('link', { name: '动态 条未读' })).toHaveAttribute('aria-current', 'page')

    // 一整页列表；点一条进会话，整屏，返回回到动态
    fireEvent.click(await screen.findByRole('link', { name: /提到了你/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/activity/t/t1/c/c1'))
    const back = await screen.findByRole('link', { name: '返回' })
    expect(back).toHaveAttribute('href', '/activity')
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
  })
})
