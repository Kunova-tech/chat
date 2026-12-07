import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { meKey } from '../api/account'
import type { Me, Member } from '../api/types'
import { avatarOf } from './names'
import { handle } from './realtime'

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
    notifyLevel: 'all' as const,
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
})
