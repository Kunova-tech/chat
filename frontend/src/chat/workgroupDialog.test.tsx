import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { Conversation, Member } from '../api/types'
import { announcementBlocks, canManageTopic, canOpenWorkgroup } from './listRules'
import { TopicDialog } from './topics'

const me = { id: 'boss', role: 'member' }
const channel = {
  id: 'c1',
  teamId: 't1',
  type: 'channel',
  name: 'Report',
  isPrivate: true,
  isDefault: false,
  createdBy: 'boss',
  memberIds: ['boss', 'amy', 'ben', 'dan'],
} as Conversation
const marketing = { id: 'd1', nameZh: '市场部', nameEn: 'Marketing' }
const it_ = { id: 'd2', nameZh: '信息部', nameEn: 'IT' }
const member = (userId: string, displayName: string, department: Member['department']): Member => ({
  userId,
  displayName,
  email: null,
  role: 'member',
  joinedAt: '2026-12-01T00:00:00Z',
  avatarUrl: null,
  department,
})
const members = [
  member('boss', '老板', null),
  member('amy', 'Amy', marketing),
  member('ben', 'Ben', it_),
  member('dan', 'Dan', marketing),
  // 在团队里但不在这个频道：不能选
  member('eve', 'Eve', marketing),
]

let sent: unknown = null

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['me'], { id: 'boss', displayName: '老板', role: 'member' })
  const router = createMemoryRouter([
    { path: '*', element: <TopicDialog channel={channel} workgroup open onClose={() => undefined} /> },
  ])
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe('新建工作组', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    sent = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/me')) return Response.json({ id: 'boss', displayName: '老板', role: 'member' })
        if (url.endsWith('/api/teams/t1/members')) return Response.json(members)
        if (url.endsWith('/api/conversations/c1/workgroups') && init?.method === 'POST') {
          sent = JSON.parse(String(init.body))
          return Response.json({ ...channel, id: 'w1', name: 'Marketing', parentId: 'c1', workgroup: true }, { status: 201 })
        }
        return new Response(null, { status: 404 })
      }),
    )
  })

  it('只列频道里的人，按部门一次勾上，建的时候带上选的人', async () => {
    renderDialog()
    expect(screen.getByRole('heading', { name: '在 # Report 里新建工作组', hidden: true })).toBeTruthy()
    await screen.findByRole('checkbox', { name: /Amy/, hidden: true })
    // 自己和不在频道里的人不在名单上
    expect(screen.queryByRole('checkbox', { name: /Eve/, hidden: true })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /老板/, hidden: true })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '选上市场部的 2 个人', hidden: true }))
    expect((screen.getByRole('checkbox', { name: /Amy/, hidden: true }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: /Dan/, hidden: true }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: /Ben/, hidden: true }) as HTMLInputElement).checked).toBe(false)

    fireEvent.change(screen.getByRole('textbox', { name: '工作组名', hidden: true }), { target: { value: ' Marketing ' } })
    fireEvent.click(screen.getByRole('button', { name: '新建工作组', hidden: true }))
    await waitFor(() => expect(sent).toEqual({ name: 'Marketing', memberIds: ['amy', 'dan'] }))
  })
})

describe('工作组的权限', () => {
  const team = { id: 't1', name: 'Kunzz', role: 'admin' } as Parameters<typeof canOpenWorkgroup>[1]

  it('只有选人频道的频道主能开工作组', () => {
    expect(canOpenWorkgroup(channel, team, me)).toBe(true)
    expect(canOpenWorkgroup(channel, team, { id: 'amy', role: 'member' })).toBe(false)
    expect(canOpenWorkgroup({ ...channel, isDefault: true }, team, me)).toBe(false)
    expect(canOpenWorkgroup({ ...channel, isPrivate: false }, team, me)).toBe(false)
  })

  it('工作组只归频道主：开它的人转让了频道以后管不了', () => {
    const workgroup = { ...channel, id: 'w1', parentId: 'c1', workgroup: true, createdBy: 'boss' } as Conversation
    const handedOver = { ...channel, createdBy: 'amy' }
    expect(canManageTopic(workgroup, channel, team, me)).toBe(true)
    expect(canManageTopic(workgroup, handedOver, team, me)).toBe(false)
    expect(canManageTopic(workgroup, handedOver, team, { id: 'amy', role: 'member' })).toBe(true)
    // 话题照旧：开它的人一直能管
    expect(canManageTopic({ ...workgroup, workgroup: false }, handedOver, team, me)).toBe(true)
  })
})

describe('公告模式', () => {
  // 我在团队里不是负责人
  const team = { id: 't1', name: 'Kunzz', role: 'member' } as Parameters<typeof announcementBlocks>[1]
  const announcing = { ...channel, postPolicy: 'leaders' } as Conversation

  it('频道主能在自己的频道里发，别的成员不能', () => {
    expect(announcementBlocks(announcing, team, me)).toBe(false)
    expect(announcementBlocks(announcing, team, { id: 'amy', role: 'member' })).toBe(true)
  })

  it('话题和工作组不跟频道的公告模式', () => {
    const amy = { id: 'amy', role: 'member' }
    expect(announcementBlocks({ ...announcing, id: 'topic', parentId: channel.id }, team, amy)).toBe(false)
    expect(announcementBlocks({ ...announcing, id: 'wg', parentId: channel.id, workgroup: true }, team, amy)).toBe(false)
  })
})
