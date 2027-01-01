import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { useCallStore } from '../calls/callStore'
import { copyText } from '../lib/clipboard'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

vi.mock('../lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))

// jsdom 没有 showModal：补一个，行为和浏览器一样（加 open、关的时候发 close 事件、焦点回到打开前的元素）
const opener = new WeakMap<HTMLDialogElement, Element | null>()
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    opener.set(this, document.activeElement)
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    const back = opener.get(this)
    if (back instanceof HTMLElement) back.focus()
    this.dispatchEvent(new Event('close'))
  }
})

type TestPerson = { id: string; displayName: string; email: string; avatarUrl: null; active: boolean } & Record<string, unknown>
const basePeople: TestPerson[] = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: '王芳', email: 'wang@kunzz.example', avatarUrl: null, active: true },
  { id: 'u3', displayName: '李娜', email: 'li@kunzz.example', avatarUrl: null, active: false },
  { id: 'u4', displayName: '赵磊', email: 'zhao@kunzz.example', avatarUrl: null, active: true },
]
let people = basePeople

const chat = (patch: Partial<Conversation>): Conversation => ({
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 1,
  lastReadSeq: 1,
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

const message = (senderId: string, patch: Partial<Message> = {}): Message =>
  ({
    id: `m-${senderId}`,
    conversationId: 'c1',
    seq: 1,
    updatedSeq: 1,
    senderId,
    clientMsgId: `x-${senderId}`,
    body: `hello from ${senderId}`,
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-03T09:45:00Z',
    systemEvent: null,
    ...patch,
  }) as Message

function backend(chats: Conversation[], messages: Message[] = [], presence: Record<string, 'online' | 'away'> = {}) {
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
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
    if (url === '/api/chats' && method === 'GET') return { status: 200, body: chats }
    if (url === '/api/chats' && method === 'POST') return { status: 200, body: chat({ id: 'd9', memberIds: ['u1', 'u2'] }) }
    if (url === '/api/chats/groups' && method === 'POST') return { status: 201, body: chat({ id: 'g9', memberIds: ['u1', 'u2', 'u4'] }) }
    if (url === '/api/chats/c1/name') {
      return { status: 200, body: { ...chats[0], name: JSON.parse(init!.body as string).name } }
    }
    if (url === '/api/presence/status') return { status: 200, body: presence }
    if (url === '/api/presence/u2/last-seen') {
      return { status: 200, body: { lastSeenAt: new Date(Date.now() - 5.5 * 60_000).toISOString() } }
    }
    if (url === '/api/calendar/availability/u2') {
      return {
        status: 200,
        body: {
          timeZone: null,
          workDays: [1, 2, 3, 4, 5],
          workStart: '09:00',
          workEnd: '18:00',
          busyUntil: null,
          nextBusyAt: null,
        },
      }
    }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
      const ids = u.searchParams.get('ids')!.split(',')
      return { status: 200, body: people.filter((p) => ids.includes(p.id)) }
    }
    // 选人弹窗里搜同事：在职的、不含自己
    if (u.pathname === '/api/users' && u.searchParams.has('query')) {
      return { status: 200, body: people.filter((p) => p.active && p.id !== 'u1') }
    }
    if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages, hasMore: false, syncSeq: 1 } }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const callsTo = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], method: string, path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url) === path && ((init as RequestInit | undefined)?.method ?? 'GET') === method)
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

describe('profile cards and group info', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    people = basePeople
    useCallStore.setState({ incoming: null, current: null, accepting: null })
  })

  it('dmTitle: clicking the title of a 1-to-1 chat opens the other person card, without 发消息', async () => {
    renderAt('/chat/c/c1', backend([chat({})], [], { u2: 'online' }))

    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    expect(within(card).getByText('wang@kunzz.example')).toBeInTheDocument()
    expect(await within(card).findByText('在线')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: '发消息' })).not.toBeInTheDocument()

    fireEvent.click(within(card).getByRole('button', { name: '复制邮箱' }))
    await waitFor(() => expect(copyText).toHaveBeenCalledWith('wang@kunzz.example'))
    expect(await within(card).findByText('已复制')).toBeInTheDocument()
  })

  it('away: a colleague who stepped away shows a yellow dot, and the header and card say when they were last active', async () => {
    renderAt('/chat/c/c1', backend([chat({})], [], { u2: 'away' }))

    await waitFor(() => expect(document.querySelector('.convo-sub')).toHaveTextContent('最后在线：5 分钟前'))
    // 左栏：黄点，读屏软件读到「离开」，不只靠颜色
    const item = await screen.findByRole('link', { name: /王芳，离开/ })
    expect(item.querySelector('.presence-dot')).toHaveClass('is-away')
    expect(item.querySelector('.presence-dot')).not.toHaveClass('is-online')

    fireEvent.click(document.querySelector<HTMLElement>('.convo-title-button')!)
    const card = await screen.findByRole('dialog')
    expect(await within(card).findByText('最后在线：5 分钟前')).toBeInTheDocument()
  })

  it('messageDot: the avatar next to a colleague message has the same presence dot as the list, mine has none', async () => {
    const msgs = [message('u2', { seq: 1 }), message('u4', { seq: 2 }), message('u1', { seq: 3 })]
    renderAt('/chat/c/c1', backend([chat({ type: 'group', memberIds: ['u1', 'u2', 'u4'] })], msgs, { u2: 'online', u4: 'away' }))

    await waitFor(() => expect(document.querySelector('#msg-m-u2 .msg-avatar .presence-dot')).toHaveClass('is-online'))
    expect(document.querySelector('#msg-m-u4 .msg-avatar .presence-dot')).toHaveClass('is-away')
    expect(document.querySelector('#msg-m-u1 .presence-dot')).toBeNull()
  })

  it('lastSeen: an offline colleague card says when they were last online', async () => {
    renderAt('/chat/c/c1', backend([chat({})]))
    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    expect(await within(card).findByText('最后在线：5 分钟前')).toBeInTheDocument()
  })

  it('lastSeen: the chat header says it too, and says nothing extra while they are online', async () => {
    renderAt('/chat/c/c1', backend([chat({})]))
    await waitFor(() => expect(document.querySelector('.convo-sub')).toHaveTextContent('最后在线：5 分钟前'))
    cleanup()
    const { fetchMock } = renderAt('/chat/c/c1', backend([chat({})], [], { u2: 'online' }))
    await waitFor(() => expect(document.querySelector('.convo-sub')).toHaveTextContent('在线'))
    expect(document.querySelector('.convo-sub')).not.toHaveTextContent('最后')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('last-seen'))).toBe(false)
  })

  it('availability: the card shows free / busy and work hours like Teams', async () => {
    renderAt('/chat/c/c1', backend([chat({})], [], { u2: 'online' }))
    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    expect(await within(card).findByText('今天都空闲')).toBeInTheDocument()
    expect(within(card).getByText('工作时间：周一至周五 09:00–18:00')).toBeInTheDocument()
  })

  it('away: group info lists who is away', async () => {
    renderAt('/chat/c/c1', backend([chat({ type: 'group', memberIds: ['u1', 'u2', 'u3'] })], [], { u1: 'online', u2: 'away' }))
    fireEvent.click(await screen.findByRole('button', { name: /王芳.*李娜/ }))
    const box = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
    const row = (await within(box).findByRole('button', { name: /王芳/ })).closest('li')!
    expect(await within(row).findByText('离开')).toBeInTheDocument()
  })

  it('groupRename: the group info box starts from the current name and saves a new one', async () => {
    const { fetchMock } = renderAt('/chat/c/c1', backend([chat({ type: 'group', memberIds: ['u1', 'u2', 'u3'] })]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳.*李娜/ }))
    const box = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
    const input = within(box).getByLabelText('群名') as HTMLInputElement
    expect(input.value).toBe('')
    expect(input.placeholder).toContain('王芳')
    expect(within(box).getByText('成员（3）')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: '项目组' } })
    fireEvent.click(within(box).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(callsTo(fetchMock, 'PUT', '/api/chats/c1/name')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, 'PUT', '/api/chats/c1/name')[0])).toEqual({ name: '项目组' })
  })

  it('groupRename: over 64 characters disables save and says why', async () => {
    renderAt('/chat/c/c1', backend([chat({ type: 'group', name: '旧名字', memberIds: ['u1', 'u2', 'u3'] })]))

    fireEvent.click(await screen.findByRole('button', { name: /旧名字/ }))
    const box = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
    const input = within(box).getByLabelText('群名') as HTMLInputElement
    expect(input.value).toBe('旧名字')
    fireEvent.change(input, { target: { value: '长'.repeat(65) } })
    expect(within(box).getByText('群名最多 64 个字')).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: '保存' })).toBeDisabled()
  })

  it('groupMembers: a member opens a card, 发消息 opens the chat with them, deactivated ones cannot', async () => {
    const { fetchMock, router } = renderAt(
      '/chat/c/c1',
      backend([chat({ type: 'group', memberIds: ['u1', 'u2', 'u3'] })]),
    )

    fireEvent.click(await screen.findByRole('button', { name: /王芳.*李娜/ }))
    const box = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
    const cardWith = async (email: string) =>
      await waitFor(() => {
        const found = screen.getAllByRole('dialog').find((d) => within(d).queryByText(email))
        if (!found) throw new Error('no card')
        return found
      })

    fireEvent.click(await within(box).findByRole('button', { name: /李娜/ }))
    const dead = await cardWith('li@kunzz.example')
    expect(within(dead).getByText('已停用')).toBeInTheDocument()
    expect(within(dead).queryByRole('button', { name: '发消息' })).not.toBeInTheDocument()
    fireEvent.click(within(dead).getByRole('button', { name: '关闭' }))

    fireEvent.click(within(box).getByRole('button', { name: /王芳/ }))
    const card = await cardWith('wang@kunzz.example')
    fireEvent.click(within(card).getByRole('button', { name: '发消息' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/d9'))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/chats')[0])).toEqual({ userIds: ['u2'] })
  })

  it('messageAuthor: other people names open a card, your own is not a button', async () => {
    renderAt('/chat/c/c1', backend([chat({})], [message('u2'), message('u1', { id: 'm-u1b', seq: 2, clientMsgId: 'x2' })]))

    expect(await screen.findByText('hello from u1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ana' })).not.toBeInTheDocument()
    const names = await screen.findAllByRole('button', { name: '王芳' })
    fireEvent.click(names[names.length - 1])
    expect(await screen.findByText('wang@kunzz.example')).toBeInTheDocument()
  })

  it('escape: closing the card puts focus back on the button that opened it', async () => {
    renderAt('/chat/c/c1', backend([chat({})]))

    const title = await screen.findByRole('button', { name: /王芳/ })
    title.focus()
    fireEvent.click(title)
    const card = await screen.findByRole('dialog')
    // 浏览器按 Esc 就是对打开的 dialog 调 close()
    ;(card as HTMLDialogElement).close()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(title).toHaveFocus()
  })

  it('details: the card shows the department and a phone you can dial or copy, all on one page', async () => {
    people = basePeople.map((p) => (p.id === 'u2' ? { ...p, department: { id: 'd1', nameZh: '财务部', nameEn: 'Finance' }, phone: '+60 12-345 678' } : p))
    renderAt('/chat/c/c1', backend([chat({})]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    expect(await within(card).findByText('财务部')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: '+60 12-345 678' })).toHaveAttribute('href', 'tel:+6012345678')
    expect(within(card).getByRole('link', { name: 'wang@kunzz.example' })).toHaveAttribute('href', 'mailto:wang@kunzz.example')
    fireEvent.click(within(card).getByRole('button', { name: '复制电话' }))
    await waitFor(() => expect(copyText).toHaveBeenCalledWith('+60 12-345 678'))
  })

  it('details: someone in several departments shows all of them, the main one first', async () => {
    const hr = { id: 'd1', nameZh: '人事部', nameEn: 'HR' }
    const tech = { id: 'd2', nameZh: '技术部', nameEn: 'Tech' }
    people = basePeople.map((p) => (p.id === 'u2' ? { ...p, department: tech, departments: [tech, hr] } : p))
    renderAt('/chat/c/c1', backend([chat({})]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    await within(card).findByText('技术部')
    expect([...card.querySelectorAll('.person-card-role')].map((x) => x.textContent)).toEqual(['技术部', '人事部'])
  })

  it('details: only what is filled in shows; nothing filled means no role line and no phone row', async () => {
    people = basePeople.map((p) => (p.id === 'u2' ? { ...p, department: { id: 'd2', nameZh: '销售部', nameEn: null }, phone: null } : p))
    renderAt('/chat/c/c1', backend([chat({})]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    expect(await within(card).findByText('销售部')).toBeInTheDocument()
    expect(within(card).queryByText(/·/)).not.toBeInTheDocument()
    expect(within(card).queryByText('电话')).not.toBeInTheDocument()
    expect(within(card).getByText('邮箱')).toBeInTheDocument()
  })

  it('details: a deactivated colleague shows no phone and no call or message buttons', async () => {
    people = basePeople.map((p) => (p.id === 'u3' ? { ...p, department: { id: 'd3', nameZh: '仓库', nameEn: null }, phone: '123' } : p))
    renderAt('/chat/c/c1', backend([chat({ type: 'group', memberIds: ['u1', 'u2', 'u3'] })]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳.*李娜/ }))
    const box = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
    fireEvent.click(await within(box).findByRole('button', { name: /李娜/ }))
    const card = await waitFor(() => {
      const found = screen.getAllByRole('dialog').find((d) => within(d).queryByText('li@kunzz.example'))
      if (!found) throw new Error('no card')
      return found
    })
    expect(within(card).getByText('仓库')).toBeInTheDocument()
    expect(within(card).queryByText('123')).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: '语音通话' })).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: '发消息' })).not.toBeInTheDocument()
  })

  it('voiceCall: 语音通话 opens the chat with them and starts a voice call there', async () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    const { fetchMock, router } = renderAt('/chat/c/c1', backend([chat({ type: 'group', memberIds: ['u1', 'u2', 'u3'] })]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳.*李娜/ }))
    const box = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
    fireEvent.click(await within(box).findByRole('button', { name: /王芳/ }))
    const card = await waitFor(() => {
      const found = screen.getAllByRole('dialog').find((d) => within(d).queryByText('wang@kunzz.example'))
      if (!found) throw new Error('no card')
      return found
    })
    fireEvent.click(within(card).getByRole('button', { name: '语音通话' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('d9', 'voice'))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/chats')[0])).toEqual({ userIds: ['u2'] })
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/d9'))
  })

  it('voiceCall: on an insecure address the card stays open and says why', async () => {
    vi.stubGlobal('isSecureContext', false)
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    renderAt('/chat/c/c1', backend([chat({})]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    fireEvent.click(await within(card).findByRole('button', { name: '语音通话' }))
    expect(await within(card).findByRole('alert')).toBeInTheDocument()
    expect(start).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('newGroup: 建群聊 on a colleague card opens the picker with them already picked; one more person creates a new group', async () => {
    const { fetchMock, router } = renderAt('/chat/c/c1', backend([chat({})]))

    fireEvent.click(await screen.findByRole('button', { name: /王芳/ }))
    const card = await screen.findByRole('dialog')
    fireEvent.click(await within(card).findByRole('button', { name: '建群聊' }))

    const picker = await screen.findByRole('dialog', { name: '和 王芳 建群聊' })
    expect(within(picker).getByRole('list', { name: '已选 1 人' })).toHaveTextContent('王芳')
    // 只有他一个人时还不能建（那是私聊，用「发消息」）
    expect(within(picker).getByRole('button', { name: '建群' })).toBeDisabled()

    fireEvent.click(await within(picker).findByRole('button', { name: /赵磊/ }))
    fireEvent.click(within(picker).getByRole('button', { name: '建群' }))
    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/chats/groups')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, 'POST', '/api/chats/groups')[0])).toEqual({ name: 'Ana、王芳、赵磊', userIds: ['u2', 'u4'] })
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/g9'))
  })

  it('newGroup: a deactivated colleague card has no 建群聊', async () => {
    renderAt('/chat/c/c1', backend([chat({ type: 'group', memberIds: ['u1', 'u2', 'u3'] })]))
    fireEvent.click(await screen.findByRole('button', { name: /王芳.*李娜/ }))
    const box = (await screen.findByRole('heading', { name: '群信息', level: 1 })).closest('.group-info-page') as HTMLElement
    fireEvent.click(await within(box).findByRole('button', { name: /李娜/ }))
    const card = await waitFor(() => {
      const found = screen.getAllByRole('dialog').find((d) => within(d).queryByText('li@kunzz.example'))
      if (!found) throw new Error('no card')
      return found
    })
    expect(within(card).getByText('已停用')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: '建群聊' })).not.toBeInTheDocument()
  })
})
