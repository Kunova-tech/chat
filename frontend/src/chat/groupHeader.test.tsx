import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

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

const group = (patch: Partial<Conversation> = {}): Conversation => ({
  id: 'g1',
  teamId: null,
  type: 'group',
  name: '项目组',
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2', 'u3'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  iconUrl: null,
  ...patch,
})

const people = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: '王芳', email: 'wang@kunzz.example', avatarUrl: '/api/users/u2/avatar/0123456789', active: true },
  { id: 'u3', displayName: '李明', email: 'li@kunzz.example', avatarUrl: null, active: true },
]

function backend(chat: Conversation) {
  return (url: string, init?: RequestInit) => {
    const u = new URL(url, 'http://x')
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
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [chat] }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) return { status: 200, body: people }
    if (u.pathname === '/api/users') return { status: 200, body: [] }
    if (url === '/api/chats/g1/icon' && method === 'DELETE') return { status: 204 }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    return { status: 404, body: { code: 'unknown' } }
  }
}

describe('group chat header', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
  })
  afterEach(() => vi.unstubAllGlobals())

  it('desktop: the people button shows the member count and opens the member list with Add people', async () => {
    stubViewport(false)
    renderAt('/chat/c/g1', backend(group()))

    const button = await screen.findByRole('button', { name: '成员（3）' })
    expect(button).toHaveTextContent('3')
    expect(button.closest('header')).not.toBeNull()
    fireEvent.click(button)

    const menu = await screen.findByRole('menu', { name: '成员（3）' })
    expect(within(menu).getByRole('menuitem', { name: '添加人员' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: '王芳' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: /Ana/ })).toHaveTextContent('（你）')

    fireEvent.click(within(menu).getByRole('menuitem', { name: '添加人员' }))
    expect(await screen.findByRole('dialog', { name: '添加成员' })).toBeInTheDocument()
  })

  it('phone: the people button opens a bottom sheet with Add people', async () => {
    stubViewport(true)
    renderAt('/chat/c/g1', backend(group()))

    fireEvent.click(await screen.findByRole('button', { name: '成员（3）' }))
    const sheet = await screen.findByRole('dialog', { name: '成员（3）' })
    expect(within(sheet).getByRole('button', { name: /王芳/ })).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: '添加人员' }))
    expect(await screen.findByRole('dialog', { name: '添加成员' })).toBeInTheDocument()
  })

  it('direct chats and channels have no people button', async () => {
    stubViewport(false)
    renderAt('/chat/c/g1', backend(group({ type: 'dm', memberIds: ['u1', 'u2'] })))

    await screen.findByRole('button', { name: '更多操作' })
    expect(screen.queryByRole('button', { name: /^成员（/ })).not.toBeInTheDocument()
  })

  it('without an icon the header shows the other members photos', async () => {
    stubViewport(false)
    renderAt('/chat/c/g1', backend(group()))

    await screen.findByRole('button', { name: '成员（3）' })
    const head = document.querySelector('.convo-head-icon')!
    await waitFor(() => expect(head.querySelector('.group-avatar')).toHaveClass('is-pair'))
    expect(head.querySelector('img')).toHaveAttribute('src', '/api/users/u2/avatar/0123456789')
  })

  it('with an icon the header shows the icon', async () => {
    stubViewport(false)
    const icon = '/api/chats/g1/icon/abcdef0123'
    renderAt('/chat/c/g1', backend(group({ iconUrl: icon })))

    await screen.findByRole('button', { name: '成员（3）' })
    const head = document.querySelector('.convo-head-icon')!
    await waitFor(() => expect(head.querySelector('img')).toHaveAttribute('src', icon))
    expect(head.querySelector('.group-avatar')).toHaveClass('is-single')
  })

  it('group info: Change picture and Remove are offered when there is an icon, Remove calls the API', async () => {
    stubViewport(false)
    const { fetchMock } = renderAt('/chat/c/g1', backend(group({ iconUrl: '/api/chats/g1/icon/abcdef0123' })))

    fireEvent.click(await screen.findByRole('button', { name: '项目组' }))
    const info = await screen.findByRole('dialog', { name: '群信息' })
    expect(within(info).getByRole('button', { name: '更换图标' })).toBeInTheDocument()
    expect(within(info).getByRole('button', { name: '添加人员' })).toBeInTheDocument()
    fireEvent.click(within(info).getByRole('button', { name: '移除' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url, init]) => String(url) === '/api/chats/g1/icon' && (init as RequestInit).method === 'DELETE'),
      ).toBe(true),
    )
    await waitFor(() => expect(within(info).queryByRole('button', { name: '移除' })).not.toBeInTheDocument())
    expect(within(info).getByRole('button', { name: '上传图标' })).toBeInTheDocument()
  })
})
