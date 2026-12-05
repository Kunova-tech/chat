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
      username: 'me@kunzz',
      displayName: 'Me',
      companyName: 'Kunzz',
      companyCode: 'kunzz',
      mustChangePassword: false,
      role: 'employee',
      platformAdmin: false,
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
