import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { presenceKey } from '../api/conversations'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { MemberGroups } from './MemberGroups'
import type { MemberMap } from './names'

const people: MemberMap = new Map([
  ['u1', { displayName: 'Me Myself', avatarUrl: null }],
  ['u2', { displayName: 'Lead Lee', avatarUrl: null }],
  ['u3', { displayName: 'Busy Bee', avatarUrl: null }],
  ['u4', { displayName: 'Away Amy', avatarUrl: null }],
  ['u5', { displayName: 'Gone Gus', avatarUrl: null }],
])

function renderGroups(c: Partial<Conversation>, limit = 12, onOpen = vi.fn()) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200 })))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(meKey, { id: 'u1', displayName: 'Me Myself' })
  client.setQueryData(presenceKey, { u1: 'online', u2: 'online', u3: 'dnd', u4: 'away' })
  client.setQueryData(['teams', 't1', 'members'], [
    { userId: 'u2', role: 'admin' },
    { userId: 'u1', role: 'member' },
  ])
  const conversation = { id: 'c1', teamId: 't1', type: 'channel', memberIds: ['u5', 'u4', 'u3', 'u2', 'u1'], ...c } as Conversation
  render(
    <QueryClientProvider client={client}>
      <MemberGroups conversation={conversation} members={people} limit={limit} onOpen={onOpen} />
    </QueryClientProvider>,
  )
  return onOpen
}

const namesIn = (group: HTMLElement) =>
  [...group.querySelectorAll('.members-row-text > .name-clip:first-child')].map((el) => el.textContent)

describe('member groups in the details panel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
  })

  it('channel: team owners first, then members; online before offline; status line and faded offline', () => {
    const onOpen = renderGroups({})
    const leads = screen.getByRole('region', { name: '负责人' })
    const members = screen.getByRole('region', { name: '成员' })
    expect(within(leads).getByText('负责人 — 1')).toBeInTheDocument()
    expect(namesIn(leads)).toEqual(['Lead Lee'])
    expect(namesIn(members)).toEqual(['Me Myself（你）', 'Busy Bee', 'Away Amy', 'Gone Gus'])
    expect(within(members).getByText('请勿打扰')).toBeInTheDocument()
    expect(within(members).getByText('离线').closest('.members-row')).toHaveClass('is-offline')
    fireEvent.click(screen.getByText('Busy Bee'))
    expect(onOpen).toHaveBeenCalledWith('u3')
  })

  it('group: owner, admins, members', () => {
    renderGroups({ type: 'group', teamId: null, ownerId: 'u4', adminIds: ['u3'] })
    expect(namesIn(screen.getByRole('region', { name: '群主' }))).toEqual(['Away Amy'])
    expect(namesIn(screen.getByRole('region', { name: '管理员' }))).toEqual(['Busy Bee'])
    expect(namesIn(screen.getByRole('region', { name: '成员' }))).toHaveLength(3)
  })

  it('limit cuts the list but the group count stays the full number', () => {
    renderGroups({}, 3)
    const members = screen.getByRole('region', { name: '成员' })
    expect(within(members).getByText('成员 — 4')).toBeInTheDocument()
    expect(namesIn(members)).toEqual(['Me Myself（你）', 'Busy Bee'])
  })
})
