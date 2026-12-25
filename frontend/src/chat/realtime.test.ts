import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { meKey } from '../api/account'
import type { CallInfo, Conversation, Me, Member, Message } from '../api/types'
import { useMessageStore } from './messageStore'
import { avatarOf } from './names'
import { handle, resync } from './realtime'

const member = (patch: Partial<Member> = {}): Member => ({
  userId: 'u2',
  displayName: 'Hong Soon',
  email: null,
  role: 'member',
  joinedAt: '2026-12-01T08:00:00Z',
  avatarUrl: null,
  ...patch,
})

const membersKey = ['teams', 't1', 'members']
const mapOf = (qc: QueryClient) => new Map((qc.getQueryData<Member[]>(membersKey) ?? []).map((m) => [m.userId, m]))

describe('realtime events', () => {
  it('user.updated with avatarUrl updates members', () => {
    const qc = new QueryClient()
    qc.setQueryData(membersKey, [member(), member({ userId: 'u3', displayName: 'Other' })])
    const url = '/api/users/u2/avatar/0123456789'
    handle(qc, 'u1', {
      type: 'user.updated',
      conversationId: null,
      seq: null,
      occurredAt: '2026-12-05T08:00:00Z',
      data: { userId: 'u2', displayName: 'Hong Ming Soon', avatarUrl: url },
    })
    const map = mapOf(qc)
    expect(avatarOf(map, 'u2')).toBe(url)
    expect(map.get('u2')?.displayName).toBe('Hong Ming Soon')
    expect(avatarOf(map, 'u3')).toBeNull()

    // 删了照片：地址变回 null
    handle(qc, 'u1', {
      type: 'user.updated',
      conversationId: null,
      seq: null,
      occurredAt: '2026-12-05T08:01:00Z',
      data: { userId: 'u2', displayName: 'Hong Ming Soon', avatarUrl: null },
    })
    expect(avatarOf(mapOf(qc), 'u2')).toBeNull()
  })

  it('me.updated with avatarUrl updates me and my member row', () => {
    const qc = new QueryClient()
    qc.setQueryData<Me>(meKey, {
      id: 'u1',
      email: 'me@example.com',
      displayName: 'Me',
      companyName: 'Kunzz',
      role: 'employee',
      locale: 'zh-CN',
      theme: 'system',
      policyAccepted: true,
      avatarUrl: null,
    })
    qc.setQueryData(membersKey, [member({ userId: 'u1', displayName: 'Me' })])
    const url = '/api/users/u1/avatar/abcdefabcd'
    handle(qc, 'u1', {
      type: 'me.updated',
      conversationId: null,
      seq: null,
      occurredAt: '2026-12-05T08:00:00Z',
      data: { displayName: 'Me', locale: 'zh-CN', theme: 'system', avatarUrl: url },
    })
    expect(qc.getQueryData<Me>(meKey)?.avatarUrl).toBe(url)
    expect(avatarOf(mapOf(qc), 'u1')).toBe(url)
  })

  it('avatarOf without a user is null', () => {
    expect(avatarOf(new Map(), undefined)).toBeNull()
    expect(avatarOf(new Map(), 'gone')).toBeNull()
  })
})

describe('company chats in realtime', () => {
  const chat = {
    id: 'd1',
    teamId: null,
    type: 'dm' as const,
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
    notifyLevel: 'all' as const,
    postPolicy: 'everyone' as const,
  }

  it('realtimeChatUpsert: conversation.added without a team goes into the chats list', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [])
    handle(qc, 'u1', { type: 'conversation.added', conversationId: 'd1', seq: null, occurredAt: '2026-12-05T08:00:00Z', data: chat })
    expect(qc.getQueryData<{ id: string }[]>(['chats'])?.map((c) => c.id)).toEqual(['d1'])

    // 离开了：从聊天列表里拿掉
    handle(qc, 'u1', {
      type: 'conversation.removed',
      conversationId: 'd1',
      seq: null,
      occurredAt: '2026-12-05T08:01:00Z',
      data: {},
    })
    expect(qc.getQueryData<{ id: string }[]>(['chats'])).toEqual([])
  })

  it('an older conversation.added does not take back the latest message time a refetch already brought', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [{ ...chat, lastSeq: 1, lastMessageAt: '2026-12-07T08:00:00Z', unreadCount: 1 }])
    handle(qc, 'u1', { type: 'conversation.added', conversationId: 'd1', seq: null, occurredAt: '2026-12-07T07:59:00Z', data: chat })
    const [c] = qc.getQueryData<(typeof chat & { lastSeq: number; lastMessageAt: string | null })[]>(['chats'])!
    expect([c.lastSeq, c.lastMessageAt]).toEqual([1, '2026-12-07T08:00:00Z'])
  })

  it('chats.order from another device sets the Recent positions, unpins listed ones and clears the rest', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [
      { ...chat, id: 'a', pinned: true, pinPosition: 1 },
      { ...chat, id: 'b' },
      { ...chat, id: 'c', recentPosition: 5 },
    ])
    const order = (ids: string[]) =>
      handle(qc, 'u1', { type: 'chats.order', conversationId: null, seq: null, occurredAt: '2026-12-07T08:00:00Z', data: { ids } })
    const state = () =>
      qc.getQueryData<(typeof chat)[]>(['chats'])?.map((c) => [c.id, c.pinned, c.recentPosition] as const)

    order(['b', 'a'])
    expect(state()).toEqual([
      ['a', false, 2],
      ['b', false, 1],
      ['c', false, null],
    ])
    // 空数组：回到按时间排
    order([])
    expect(state()).toEqual([
      ['a', false, null],
      ['b', false, null],
      ['c', false, null],
    ])
  })

  it('channels.order from another device orders that team\'s channels only', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [{ ...chat, id: 'x', recentPosition: 1 }])
    qc.setQueryData(['teams', 't1', 'conversations'], [
      { ...chat, id: 'a', teamId: 't1', pinned: true, pinPosition: 1 },
      { ...chat, id: 'b', teamId: 't1', recentPosition: 3 },
    ])
    const order = (ids: string[]) =>
      handle(qc, 'u1', {
        type: 'channels.order', conversationId: null, seq: null, occurredAt: '2026-12-07T08:00:00Z', data: { teamId: 't1', ids },
      })
    const state = () =>
      qc.getQueryData<(typeof chat)[]>(['teams', 't1', 'conversations'])?.map((c) => [c.id, c.pinned, c.recentPosition] as const)

    order(['a'])
    expect(state()).toEqual([
      ['a', false, 1],
      ['b', false, null],
    ])
    order([])
    expect(state()).toEqual([
      ['a', false, null],
      ['b', false, null],
    ])
    // 聊天的「最近」不受影响
    expect(qc.getQueryData<(typeof chat)[]>(['chats'])?.[0].recentPosition).toBe(1)
  })

  it('team.updated refetches the team list, its members and the admin team list', () => {
    const qc = new QueryClient()
    qc.setQueryData(['teams'], [])
    qc.setQueryData(['teams', 't1', 'members'], [])
    qc.setQueryData(['teams', 't1', 'conversations'], [])
    qc.setQueryData(['admin', 'teams'], [])
    handle(qc, 'u1', { type: 'team.updated', conversationId: null, seq: null, occurredAt: '2026-12-05T08:00:00Z', data: { teamId: 't1' } })
    expect(qc.getQueryState(['teams'])?.isInvalidated).toBe(true)
    expect(qc.getQueryState(['teams', 't1', 'members'])?.isInvalidated).toBe(true)
    expect(qc.getQueryState(['admin', 'teams'])?.isInvalidated).toBe(true)
    // 频道列表不用跟着重拉
    expect(qc.getQueryState(['teams', 't1', 'conversations'])?.isInvalidated).toBe(false)
  })

  it('team.removed drops the team from the list', () => {
    const qc = new QueryClient()
    qc.setQueryData(['teams'], [{ id: 't1', name: 'IT', role: 'member', memberCount: 1 }, { id: 't2', name: 'HR', role: 'member', memberCount: 1 }])
    handle(qc, 'u1', { type: 'team.removed', conversationId: null, seq: null, occurredAt: '2026-12-05T08:00:00Z', data: { teamId: 't1' } })
    expect(qc.getQueryData<{ id: string }[]>(['teams'])?.map((t) => t.id)).toEqual(['t2'])
  })

  it('user.updated also renames people looked up by id', () => {
    const qc = new QueryClient()
    const key = ['users', 'ids', 'u1,u2']
    qc.setQueryData(key, [{ id: 'u2', displayName: 'Old', email: 'x@y', avatarUrl: null, active: true }])
    handle(qc, 'u1', {
      type: 'user.updated',
      conversationId: null,
      seq: null,
      occurredAt: '2026-12-05T08:00:00Z',
      data: { userId: 'u2', displayName: 'New', avatarUrl: null },
    })
    expect(qc.getQueryData<{ displayName: string }[]>(key)?.[0].displayName).toBe('New')
  })
})

describe('call events', () => {
  const base = { seq: null, occurredAt: '2026-12-07T08:00:00Z' } as const

  it('call.ringing goes to the call store, stopRinging and ended clear it', async () => {
    const { useCallStore } = await import('../calls/callStore')
    useCallStore.setState({ incoming: null })
    const qc = new QueryClient()
    handle(qc, 'u1', {
      ...base,
      type: 'call.ringing',
      conversationId: 'c1',
      data: { callId: 'a', kind: 'video', callerId: 'u2' },
    })
    expect(useCallStore.getState().incoming).toEqual({ callId: 'a', conversationId: 'c1', kind: 'video', callerId: 'u2' })
    handle(qc, 'u1', { ...base, type: 'call.stopRinging', conversationId: 'c1', data: { callId: 'a', reason: 'elsewhere' } })
    expect(useCallStore.getState().incoming).toBeNull()
    useCallStore.getState().ring({ callId: 'b', conversationId: 'c1', kind: 'voice', callerId: 'u2' })
    handle(qc, 'u1', { ...base, type: 'call.ended', conversationId: 'c1', data: { callId: 'b' } })
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('call.updated puts the call in the cache, call.ended clears it and closes my call screen without leaving', async () => {
    const { useCallStore } = await import('../calls/callStore')
    const qc = new QueryClient()
    const active = { callId: 'a', conversationId: 'c1', kind: 'voice' as const, startedBy: 'u2', startedAt: '2026-12-07T08:00:00Z', participantIds: ['u2'] }
    handle(qc, 'u1', { ...base, type: 'call.updated', conversationId: 'c1', data: active })
    expect(qc.getQueryData(['call', 'c1'])).toEqual(active)
    useCallStore.setState({ current: { joinInfo: { callId: 'a', conversationId: 'c1', kind: 'voice', livekitUrl: 'ws://x', token: 't' }, minimized: false } })
    handle(qc, 'u1', { ...base, type: 'call.ended', conversationId: 'c1', data: { callId: 'a' } })
    expect(qc.getQueryData(['call', 'c1'])).toBeNull()
    expect(useCallStore.getState().current).toBeNull()
  })

  // 挂断时网页重新拿到焦点会重拉，正好撞上通话结束：迟到的回答不能盖掉事件
  it.each([
    ['nothing cached yet', false],
    ['the call already cached', true],
  ])('a late answer cannot bring back a call that call.ended cleared (%s)', async (_, cached) => {
    const qc = new QueryClient()
    const active = { callId: 'a', conversationId: 'c1', kind: 'voice' as const, startedBy: 'u2', startedAt: '2026-12-07T08:00:00Z', participantIds: [] }
    if (cached) qc.setQueryData(['call', 'c1'], active)
    let answer!: (call: typeof active) => void
    const asking = qc.fetchQuery({ queryKey: ['call', 'c1'], queryFn: () => new Promise<typeof active>((resolve) => (answer = resolve)) })
    handle(qc, 'u1', { ...base, type: 'call.ended', conversationId: 'c1', data: { callId: 'a' } })
    answer(active)
    await asking.catch(() => undefined)
    expect(qc.getQueryData(['call', 'c1'])).toBeNull()
  })

  it('a late "no call" answer cannot hide a call that call.updated just reported', async () => {
    const qc = new QueryClient()
    const active = { callId: 'b', conversationId: 'c1', kind: 'voice' as const, startedBy: 'u2', startedAt: '2026-12-07T08:00:00Z', participantIds: ['u2'] }
    let answer!: (call: null) => void
    const asking = qc.fetchQuery({ queryKey: ['call', 'c1'], queryFn: () => new Promise<null>((resolve) => (answer = resolve)) })
    handle(qc, 'u1', { ...base, type: 'call.updated', conversationId: 'c1', data: active })
    answer(null)
    await asking.catch(() => undefined)
    expect(qc.getQueryData(['call', 'c1'])).toEqual(active)
  })
})

describe('resync after reconnect', () => {
  it('hides the incoming prompt and drops cached calls so missed call.* events cannot stick', async () => {
    const { useCallStore } = await import('../calls/callStore')
    useCallStore.getState().ring({ callId: 'a', conversationId: 'c1', kind: 'voice', callerId: 'u2' })
    const qc = new QueryClient()
    const active = { callId: 'a', conversationId: 'c1', kind: 'voice' as const, startedBy: 'u2', startedAt: '2026-12-07T08:00:00Z', participantIds: ['u2'] }
    qc.setQueryData(['call', 'c1'], active)
    resync(qc)
    expect(useCallStore.getState().incoming).toBeNull()
    expect(qc.getQueryData(['call', 'c1'])).toBeUndefined()
  })
})

describe('group rename in realtime', () => {
  const group = {
    id: 'g1',
    teamId: null,
    type: 'group' as const,
    name: null,
    topic: null,
    isPrivate: false,
    isDefault: false,
    lastSeq: 3,
    lastReadSeq: 3,
    unreadCount: 0,
    lastMessageAt: null,
    memberIds: ['u1', 'u2', 'u3'],
    mentionCount: 0,
    pinned: false,
    pinPosition: null,
    recentPosition: null,
    notifyLevel: 'all' as const,
    postPolicy: 'everyone' as const,
  }
  const systemMessage = {
    id: 'm4',
    conversationId: 'g1',
    seq: 4,
    updatedSeq: 4,
    senderId: 'u2',
    clientMsgId: 's1',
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
    systemEvent: { type: 'renamed' as const, name: '项目组' },
  }
  const first = (qc: QueryClient) => qc.getQueryData<(typeof group)[]>(['chats'])![0]

  it('conversation.renamed patches the name in the chats list', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [group])
    handle(qc, 'u1', {
      type: 'conversation.renamed',
      conversationId: 'g1',
      seq: null,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { name: '项目组' },
    })
    expect(first(qc).name).toBe('项目组')
    handle(qc, 'u1', {
      type: 'conversation.renamed',
      conversationId: 'g1',
      seq: null,
      occurredAt: '2026-12-07T08:01:00Z',
      data: { name: null },
    })
    expect(first(qc).name).toBeNull()
  })

  it('conversation.icon patches the icon url in the chats list', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [group])
    handle(qc, 'u1', {
      type: 'conversation.icon',
      conversationId: 'g1',
      seq: null,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { iconUrl: '/api/chats/g1/icon/0123456789' },
    })
    expect((first(qc) as Conversation).iconUrl).toBe('/api/chats/g1/icon/0123456789')
    handle(qc, 'u1', {
      type: 'conversation.icon',
      conversationId: 'g1',
      seq: null,
      occurredAt: '2026-12-07T08:01:00Z',
      data: { iconUrl: null },
    })
    expect((first(qc) as Conversation).iconUrl).toBeNull()
  })

  it('a system message from someone else does not add unread or mention counts', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [group])
    handle(qc, 'u1', {
      type: 'message.created',
      conversationId: 'g1',
      seq: 4,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { ...systemMessage, mentionsAll: true },
    })
    const c = first(qc)
    expect(c.unreadCount).toBe(0)
    expect(c.mentionCount).toBe(0)
    expect(c.lastSeq).toBe(4)
  })

  it('a normal message from someone else still adds unread', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [group])
    handle(qc, 'u1', {
      type: 'message.created',
      conversationId: 'g1',
      seq: 4,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { ...systemMessage, body: 'hi', systemEvent: null },
    })
    expect(first(qc).unreadCount).toBe(1)
  })

  it('my own system message does not advance my lastReadSeq', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [{ ...group, lastSeq: 5, lastReadSeq: 3, unreadCount: 2 }])
    handle(qc, 'u1', {
      type: 'message.created',
      conversationId: 'g1',
      seq: 6,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { ...systemMessage, seq: 6, senderId: 'u1' },
    })
    const c = first(qc)
    expect(c.lastSeq).toBe(6)
    expect(c.lastReadSeq).toBe(3)
    expect(c.unreadCount).toBe(2)
  })

  it('my own normal message still advances lastReadSeq', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [group])
    handle(qc, 'u1', {
      type: 'message.created',
      conversationId: 'g1',
      seq: 4,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { ...systemMessage, senderId: 'u1', body: 'hi', systemEvent: null },
    })
    expect(first(qc).lastReadSeq).toBe(4)
  })

  it('read.updated recount skips system messages', () => {
    useMessageStore.getState().reset()
    useMessageStore.getState().merge(
      'g1',
      [
        { ...systemMessage, id: 'm4', seq: 4, updatedSeq: 4, mentionsAll: true },
        { ...systemMessage, id: 'm5', seq: 5, updatedSeq: 5, body: 'hi', systemEvent: null },
      ],
      { loaded: true },
    )
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [{ ...group, lastSeq: 5, lastReadSeq: 2, unreadCount: 2 }])
    handle(qc, 'u1', {
      type: 'read.updated',
      conversationId: 'g1',
      seq: null,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { lastReadSeq: 3 },
    })
    expect(first(qc).unreadCount).toBe(1)
    expect(first(qc).mentionCount).toBe(0)
    useMessageStore.getState().reset()
  })
})

describe('call records in realtime', () => {
  const chat = {
    id: 'd1',
    teamId: null,
    type: 'dm' as const,
    name: null,
    topic: null,
    isPrivate: false,
    isDefault: false,
    lastSeq: 3,
    lastReadSeq: 3,
    unreadCount: 0,
    lastMessageAt: null,
    memberIds: ['u1', 'u2'],
    mentionCount: 0,
    pinned: false,
    pinPosition: null,
    recentPosition: null,
    notifyLevel: 'all' as const,
  }
  const call: CallInfo = {
    callId: 'k1',
    kind: 'voice' as const,
    callerId: 'u2',
    answered: true,
    endReason: 'completed' as const,
    durationSeconds: 30,
    participantCount: 2,
  }
  const record: Message = {
    id: 'm4',
    conversationId: 'd1',
    seq: 4,
    updatedSeq: 4,
    senderId: 'u2',
    clientMsgId: 'k1',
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
    call,
    systemEvent: null,
  }
  const created = (data: Message) =>
    ({ type: 'message.created', conversationId: 'd1', seq: data.seq, occurredAt: '2026-12-07T08:00:00Z', data }) as const
  const first = (qc: QueryClient) => qc.getQueryData<(typeof chat)[]>(['chats'])![0]

  it('an answered call does not add unread and does not refetch the list', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [chat])
    handle(qc, 'u1', created(record))
    expect(first(qc).unreadCount).toBe(0)
    expect(first(qc).lastSeq).toBe(4)
    expect(qc.getQueryState(['chats'])?.isInvalidated).toBe(false)
  })

  it('my own call record does not mark earlier messages read', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [{ ...chat, lastReadSeq: 2, unreadCount: 1, mentionCount: 1 }])
    handle(qc, 'u2', created(record))
    expect(first(qc).lastReadSeq).toBe(2)
    expect(first(qc).unreadCount).toBe(1)
    expect(first(qc).mentionCount).toBe(1)
    expect(first(qc).lastSeq).toBe(4)
  })

  it('a missed call asks the server for the count instead of guessing', () => {
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [chat])
    handle(qc, 'u1', created({ ...record, call: { ...call, answered: false, endReason: 'missed', durationSeconds: 0 } }))
    expect(first(qc).unreadCount).toBe(0)
    expect(qc.getQueryState(['chats'])?.isInvalidated).toBe(true)
  })

  it('read.updated recount skips answered calls and system messages but keeps missed calls', () => {
    useMessageStore.getState().reset()
    useMessageStore.getState().merge(
      'd1',
      [
        { ...record, id: 'm4', seq: 4, updatedSeq: 4 },
        { ...record, id: 'm5', seq: 5, updatedSeq: 5, call: null, systemEvent: { type: 'renamed' as const, name: 'x' } },
        { ...record, id: 'm6', seq: 6, updatedSeq: 6, call: { ...call, answered: false, endReason: 'missed' as const } },
        { ...record, id: 'm7', seq: 7, updatedSeq: 7, call: null, body: 'hi' },
      ],
      { loaded: true },
    )
    const qc = new QueryClient()
    qc.setQueryData(['chats'], [{ ...chat, lastSeq: 7, lastReadSeq: 2, unreadCount: 2 }])
    handle(qc, 'u1', {
      type: 'read.updated',
      conversationId: 'd1',
      seq: null,
      occurredAt: '2026-12-07T08:00:00Z',
      data: { lastReadSeq: 3 },
    })
    expect(first(qc).unreadCount).toBe(2)
    useMessageStore.getState().reset()
  })
})
