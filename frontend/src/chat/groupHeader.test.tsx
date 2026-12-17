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
    if (url === '/api/chats/g1/admins/u2' && method === 'PUT') return { status: 200, body: { ...chat, adminIds: ['u2'] } }
    if (url === '/api/chats/g1' && method === 'PATCH') return { status: 200, body: { ...chat, managePolicy: 'admins' } }
    if (url === '/api/chats/g1' && method === 'DELETE') return { status: 204 }
    if (url === '/api/conversations/g1/members/u3' && method === 'DELETE') return { status: 204 }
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

  it('phone: ⋯ then 群资料 opens the group info page with members; adding people is in its menu', async () => {
    stubViewport(true)
    renderAt('/chat/c/g1', backend(group()))

    // 头部不再有成员按钮，成员在资料页里
    const more = await screen.findByRole('button', { name: '更多操作' })
    expect(screen.queryByRole('button', { name: '成员（3）' })).not.toBeInTheDocument()
    fireEvent.click(more)
    fireEvent.click(within(await screen.findByRole('dialog', { name: '更多操作' })).getByRole('button', { name: '群资料' }))
    await screen.findByRole('heading', { name: '群资料' })
    expect(screen.getByRole('button', { name: /成员.*3/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /通知/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
    const sheet = await screen.findByRole('dialog', { name: '更多操作' })
    fireEvent.click(within(sheet).getByRole('button', { name: '添加成员' }))
    expect(await screen.findByRole('dialog', { name: '添加成员' })).toBeInTheDocument()
  })

  it('phone: ⋯ then 聊天资料 in a direct chat opens its info page with the person, notifications and the four tabs', async () => {
    stubViewport(true)
    renderAt('/chat/c/g1', backend(group({ type: 'dm', name: null, memberIds: ['u1', 'u2'] })))

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: '更多操作' })).getByRole('button', { name: '聊天资料' }))
    await screen.findByRole('heading', { name: '聊天资料' })
    expect(screen.getByRole('button', { name: /个人资料/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /通知/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^成员/ })).not.toBeInTheDocument()
    for (const name of ['媒体', '文件', '链接', '置顶']) expect(screen.getByRole('tab', { name })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
    const sheet = await screen.findByRole('dialog', { name: '更多操作' })
    expect(within(sheet).getByRole('button', { name: '置顶这个会话' })).toBeInTheDocument()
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

  it('group info is a page: the title opens /chat/c/:id/info, back returns to the chat', async () => {
    stubViewport(false)
    const { router } = renderAt('/chat/c/g1', backend(group({})))
    fireEvent.click(await screen.findByRole('button', { name: '项目组' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/g1/info'))
    expect(screen.queryByRole('dialog', { name: '群信息' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: '群信息', level: 1 })).toBeInTheDocument()
    // 页面里没有「关闭」，左上角返回回到聊天
    expect(screen.queryByRole('button', { name: '关闭' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '返回' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/g1'))
  })

  it('group info: Change picture and Remove are offered when there is an icon, Remove calls the API', async () => {
    stubViewport(false)
    const { fetchMock } = renderAt('/chat/c/g1', backend(group({ iconUrl: '/api/chats/g1/icon/abcdef0123' })))

    fireEvent.click(await screen.findByRole('button', { name: '项目组' }))
    const info = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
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

describe('group owner and admins', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  const calls = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], method: string, path: string) =>
    fetchMock.mock.calls.filter(([url, init]) => String(url) === path && (init as RequestInit | undefined)?.method === method)

  async function openInfo() {
    fireEvent.click(await screen.findByRole('button', { name: '项目组' }))
    return (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
  }

  it('owner: sees badges, makes an admin, removes a member, locks and dissolves', async () => {
    const { fetchMock, router } = renderAt('/chat/c/g1', backend(group({ ownerId: 'u1', adminIds: [], managePolicy: 'everyone' })))
    const info = await openInfo()
    expect(within(info).getByText('群主')).toBeInTheDocument()

    fireEvent.click(within(info).getByRole('button', { name: '管理 王芳' }))
    fireEvent.click(within(info).getByRole('button', { name: '设为管理员' }))
    await waitFor(() => expect(calls(fetchMock, 'PUT', '/api/chats/g1/admins/u2')).toHaveLength(1))
    expect(await within(info).findByText('管理员')).toBeInTheDocument()

    fireEvent.click(within(info).getByRole('button', { name: '管理 李明' }))
    fireEvent.click(within(info).getByRole('button', { name: '移出群' }))
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/conversations/g1/members/u3')).toHaveLength(1))

    fireEvent.click(within(info).getByRole('switch', { name: /只有群主和管理员/ }))
    await waitFor(() => expect(calls(fetchMock, 'PATCH', '/api/chats/g1')).toHaveLength(1))
    expect(JSON.parse(calls(fetchMock, 'PATCH', '/api/chats/g1')[0][1]!.body as string)).toEqual({ managePolicy: 'admins' })

    fireEvent.click(within(info).getByRole('button', { name: '解散群组' }))
    const confirm = await screen.findByRole('dialog', { name: '解散这个群？' })
    fireEvent.click(within(confirm).getByRole('button', { name: '解散' }))
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/chats/g1')).toHaveLength(1))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })

  it('plain member of a locked group: can only look, no add people, no manage buttons', async () => {
    renderAt('/chat/c/g1', backend(group({ ownerId: 'u2', adminIds: ['u3'], managePolicy: 'admins' })))
    const info = await openInfo()
    expect(within(info).getByText('群主')).toBeInTheDocument()
    expect(within(info).getByText('管理员')).toBeInTheDocument()
    expect(within(info).getByText('这个群只有群主和管理员能改群名、群图标和拉人。')).toBeInTheDocument()
    expect(within(info).queryByRole('button', { name: '添加人员' })).not.toBeInTheDocument()
    expect(within(info).queryByRole('button', { name: '保存' })).not.toBeInTheDocument()
    expect(within(info).queryByRole('button', { name: /^管理 / })).not.toBeInTheDocument()
    expect(within(info).queryByRole('switch')).not.toBeInTheDocument()
    expect(within(info).queryByRole('button', { name: '解散群组' })).not.toBeInTheDocument()
  })

  it('admin: can remove plain members only, not the owner or other admins', async () => {
    renderAt('/chat/c/g1', backend(group({ memberIds: ['u1', 'u2', 'u3'], ownerId: 'u2', adminIds: ['u1'] })))
    const info = await openInfo()
    expect(within(info).queryByRole('button', { name: '管理 王芳' })).not.toBeInTheDocument()
    fireEvent.click(within(info).getByRole('button', { name: '管理 李明' }))
    expect(within(info).getByRole('button', { name: '移出群' })).toBeInTheDocument()
    expect(within(info).queryByRole('button', { name: '设为管理员' })).not.toBeInTheDocument()
    expect(within(info).queryByRole('button', { name: '转让群主' })).not.toBeInTheDocument()
  })

  it('owner leaving is told who takes over', async () => {
    renderAt('/chat/c/g1', backend(group({ ownerId: 'u1', adminIds: ['u3'] })))
    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '退出' }))
    expect(await screen.findByText('你是群主，退出后群主会交给 李明。')).toBeInTheDocument()
  })
})
