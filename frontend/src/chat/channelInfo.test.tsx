import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Message, Role } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { useAttachmentDrafts } from './attachmentDrafts'
import { handle } from './realtime'
import { hoverMessages } from '../test/messageTools'

// jsdom 没有 showModal：补一个（加 open、关的时候发 close 事件）。管理频道是整页，这里给别的弹窗用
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
  name: '综合',
  topic: null,
  isPrivate: false,
  isDefault: true,
  lastSeq: 1,
  lastReadSeq: 1,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2', 'u3'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

const system = (seq: number, senderId: string, systemEvent: Message['systemEvent']): Message => ({
  id: `m${seq}`,
  conversationId: 'c1',
  seq,
  updatedSeq: seq,
  senderId,
  clientMsgId: `x${seq}`,
  body: '',
  replyToId: null,
  replyTo: null,
  mentionIds: [],
  mentionsAll: false,
  reactions: [],
  attachments: [],
  editedAt: null,
  deletedAt: null,
  createdAt: '2026-12-07T09:00:00Z',
  systemEvent,
})

interface Setup {
  role?: Role
  conversation?: Conversation
  messages?: Message[]
  /** PATCH 的回答；不写就是把改的字段合进会话 */
  patchStatus?: number
  patchBody?: unknown
  locale?: 'zh-CN' | 'en'
}

function backend({ role = 'admin', conversation = channel(), messages = [], patchStatus, patchBody, locale = 'zh-CN' }: Setup) {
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
          locale,
          theme: 'system',
          policyAccepted: true,
          avatarUrl: null,
        },
      }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'IT', role, memberCount: 3 }] }
    if (url.startsWith('/api/teams/t1/conversations')) return { status: 200, body: [conversation] }
    if (url.startsWith('/api/teams/t1/members')) {
      return {
        status: 200,
        body: [
          { userId: 'u1', displayName: 'Ana', email: null, role, joinedAt: '2026-12-01T00:00:00Z', avatarUrl: null },
          { userId: 'u2', displayName: '王芳', email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z', avatarUrl: null },
          { userId: 'u3', displayName: '李娜', email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z', avatarUrl: null },
        ],
      }
    }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
      const all = [{ id: 'u4', displayName: '赵六', email: 'zhao@kunzz.example', avatarUrl: null, active: true }]
      const ids = u.searchParams.get('ids')!.split(',')
      return { status: 200, body: all.filter((p) => ids.includes(p.id)) }
    }
    if (url === '/api/conversations/c1' && method === 'PATCH') {
      if (patchStatus) return { status: patchStatus, body: patchBody }
      return { status: 200, body: { ...conversation, ...JSON.parse(init!.body as string) } }
    }
    if (url === '/api/files/v1') return { status: 200, body: 'mp4' }
    if (url.includes('/messages') && method === 'GET') {
      return { status: 200, body: { messages, hasMore: false, syncSeq: messages.length ? messages[messages.length - 1].seq : 1 } }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const patches = (fetchMock: ReturnType<typeof renderAt>['fetchMock']) =>
  fetchMock.mock.calls
    .filter(([url, init]) => String(url) === '/api/conversations/c1' && (init as RequestInit | undefined)?.method === 'PATCH')
    .map(([, init]) => JSON.parse((init as RequestInit).body as string))

/** 输入框（textarea 的 role 是 combobox，按灰字找） */
const INPUT = '发消息到 #综合'

/** 管理频道页的标题：能管的人是「管理「综合」」，别人是「「综合」频道」 */
const CHANNEL_PAGE = /^管理「.*」$|^「.*」频道$/

/** 点频道名：去管理频道页（整页），返回「设置」那块卡片 */
const openInfo = async (name = '综合') => {
  fireEvent.click(await screen.findByRole('button', { name }))
  // 手机顶栏只写这一页是什么（「频道成员」/「管理频道」），电脑上带频道名
  expect(await screen.findByRole('heading', { level: 1, name: /^管理「.*」$|^「.*」频道$|^频道成员$|^管理频道$/ })).toBeInTheDocument()
  return screen.findByRole('region', { name: '设置' })
}

describe('channel info, announcement mode and system lines', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('leaderEdits: a leader renames and writes a description, only changed fields are sent', async () => {
    const { fetchMock } = renderAt('/t/t1/c/c1', backend({}))

    const box = await openInfo()
    const name = within(box).getByLabelText('频道名') as HTMLInputElement
    const topic = within(box).getByLabelText('频道说明') as HTMLInputElement
    expect(name.value).toBe('综合')
    expect(topic.value).toBe('')

    fireEvent.change(topic, { target: { value: '  每周一的例会在这里通知  ' } })
    fireEvent.click(within(box).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    expect(patches(fetchMock)[0]).toEqual({ topic: '每周一的例会在这里通知' })
    // 存好留在这一页，「保存」变灰
    await waitFor(() => expect(within(box).getByRole('button', { name: '保存' })).toBeDisabled())
    expect(screen.getByRole('heading', { level: 1, name: CHANNEL_PAGE })).toBeInTheDocument()
  })

  it('leaderEdits: renaming sends only the name; clearing the description sends null', async () => {
    const { fetchMock } = renderAt('/t/t1/c/c1', backend({ conversation: channel({ topic: '旧说明' }) }))

    const box = await openInfo()
    fireEvent.change(within(box).getByLabelText('频道名'), { target: { value: '公告栏' } })
    fireEvent.click(within(box).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    expect(patches(fetchMock)[0]).toEqual({ name: '公告栏' })
    // 还在这一页，标题跟着新名字；接着改说明
    expect(await screen.findByRole('heading', { level: 1, name: '管理「公告栏」' })).toBeInTheDocument()
    await waitFor(() => expect(within(box).getByRole('button', { name: '保存' })).toBeDisabled())
    fireEvent.change(within(box).getByLabelText('频道说明'), { target: { value: '   ' } })
    fireEvent.click(within(box).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(2))
    expect(patches(fetchMock)[1]).toEqual({ topic: null })
  })

  it('leaderEdits: an old name over 64 characters does not block a description edit', async () => {
    const long = '长'.repeat(70)
    const { fetchMock } = renderAt('/t/t1/c/c1', backend({ conversation: channel({ name: long }) }))

    const box = await openInfo(long)
    expect(within(box).queryByText('频道名最多 64 个字')).not.toBeInTheDocument()
    fireEvent.change(within(box).getByLabelText('频道说明'), { target: { value: '说明' } })
    fireEvent.click(within(box).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    expect(patches(fetchMock)[0]).toEqual({ topic: '说明' })
  })

  it('leaderEdits: a new name over 64 characters disables save', async () => {
    renderAt('/t/t1/c/c1', backend({}))

    const box = await openInfo()
    fireEvent.change(within(box).getByLabelText('频道名'), { target: { value: '长'.repeat(65) } })
    expect(within(box).getByText('频道名最多 64 个字')).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: '保存' })).toBeDisabled()
  })

  it('announcementSwitch: the leader turns announcement mode on and off', async () => {
    const { fetchMock } = renderAt('/t/t1/c/c1', backend({}))

    const box = await openInfo()
    const toggle = within(box).getByRole('switch', { name: /只有负责人能发消息/ })
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    expect(patches(fetchMock)[0]).toEqual({ postPolicy: 'leaders' })
    await waitFor(() => expect(within(box).getByRole('switch', { name: /只有负责人能发消息/ })).toBeChecked())
  })

  it('nameTaken: 409 stays on the page and says the team already has that name', async () => {
    renderAt('/t/t1/c/c1', backend({ patchStatus: 409, patchBody: { code: 'channel_name_taken' } }))

    const box = await openInfo()
    fireEvent.change(within(box).getByLabelText('频道名'), { target: { value: '设计' } })
    fireEvent.click(within(box).getByRole('button', { name: '保存' }))
    expect(await within(box).findByText(/这个团队已经有同名频道/)).toBeInTheDocument()
    expect(within(box).getByLabelText('频道名')).toHaveValue('设计')
  })

  it('memberReadOnly: a plain member sees the info but cannot change it', async () => {
    renderAt('/t/t1/c/c1', backend({ role: 'member', conversation: channel({ topic: '例会通知', postPolicy: 'leaders' }) }))

    const box = await openInfo()
    // 名字和说明在最上面的横幅里
    expect(screen.getByRole('heading', { level: 2, name: '# 综合' })).toBeInTheDocument()
    expect(screen.getByText('例会通知')).toBeInTheDocument()
    expect(within(box).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(box).queryByRole('button', { name: '保存' })).not.toBeInTheDocument()
    // 不画拨不动的开关，写清楚开着还是关着
    expect(within(box).queryByRole('switch')).not.toBeInTheDocument()
    const rule = (label: string) => within(box).getByText(label).closest('li')!
    expect(within(rule('只有负责人能发消息')).getByText('已开启')).toBeInTheDocument()
    expect(within(rule('只有管理频道的人能开话题')).getByText('已关闭')).toBeInTheDocument()
  })

  it('header: the line under the name shows the description, or the member count when there is none', async () => {
    renderAt('/t/t1/c/c1', backend({ conversation: channel({ topic: '例会通知' }) }))
    expect(await screen.findByText('例会通知')).toBeInTheDocument()
    expect(screen.queryByText(/3 人 · \d+ 人在线/)).not.toBeInTheDocument()
  })

  it('conversationChanged: the title and description follow the push event', async () => {
    const { client } = renderAt('/t/t1/c/c1', backend({}))
    expect(await screen.findByRole('button', { name: '综合' })).toBeInTheDocument()
    expect(screen.getByText(/3 人 · \d+ 人在线/)).toBeInTheDocument()

    act(() => {
      handle(client, 'u1', {
        type: 'conversation.changed',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T09:00:00Z',
        data: { name: '公告栏', topic: '重要的事', postPolicy: 'everyone' },
      })
    })
    expect(await screen.findByRole('button', { name: '公告栏' })).toBeInTheDocument()
    expect(screen.getByText('重要的事')).toBeInTheDocument()
  })

  it('announcementComposer: members see a notice instead of the input box', async () => {
    renderAt('/t/t1/c/c1', backend({ role: 'member', conversation: channel({ postPolicy: 'leaders' }) }))
    expect(await screen.findByText('只有负责人和频道主能在这里发消息')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(INPUT)).not.toBeInTheDocument()
  })

  it('announcementComposer: leaders keep the input box', async () => {
    renderAt('/t/t1/c/c1', backend({ role: 'admin', conversation: channel({ postPolicy: 'leaders' }) }))
    expect(await screen.findByPlaceholderText(INPUT)).toBeInTheDocument()
    expect(screen.queryByText('只有负责人和频道主能在这里发消息')).not.toBeInTheDocument()
  })

  it('announcementComposer: switching on by push hides the input box for members', async () => {
    const { client } = renderAt('/t/t1/c/c1', backend({ role: 'member' }))
    expect(await screen.findByPlaceholderText(INPUT)).toBeInTheDocument()
    act(() => {
      handle(client, 'u1', {
        type: 'conversation.changed',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T09:00:00Z',
        data: { name: '综合', topic: null, postPolicy: 'leaders' },
      })
    })
    expect(await screen.findByText('只有负责人和频道主能在这里发消息')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(INPUT)).not.toBeInTheDocument()
  })

  it('roleChange: becoming a leader while the page is open brings back the input box and editing', async () => {
    const { client } = renderAt('/t/t1/c/c1', backend({ role: 'member', conversation: channel({ postPolicy: 'leaders' }) }))
    expect(await screen.findByText('只有负责人和频道主能在这里发消息')).toBeInTheDocument()

    // team.updated 之后团队列表重新拉回来，角色变成负责人
    act(() => client.setQueryData(['teams'], [{ id: 't1', name: 'IT', role: 'admin', memberCount: 3 }]))
    expect(await screen.findByPlaceholderText(INPUT)).toBeInTheDocument()
    // 开着管理频道页时角色又变了：设置跟着变成只能看、又能改（页面打开时会重新拉团队列表，所以开了以后再改角色）
    act(() => client.setQueryData(['teams'], [{ id: 't1', name: 'IT', role: 'member', memberCount: 3 }]))
    const box = await openInfo()
    await waitFor(() => expect(within(box).queryByLabelText('频道名')).not.toBeInTheDocument())
    act(() => client.setQueryData(['teams'], [{ id: 't1', name: 'IT', role: 'admin', memberCount: 3 }]))
    expect(await within(screen.getByRole('region', { name: '设置' })).findByLabelText('频道名')).toBeInTheDocument()
  })

  it('staleName: another leader renames while my page is open; saving only my description does not send the old name', async () => {
    const { fetchMock, client } = renderAt('/t/t1/c/c1', backend({}))

    const box = await openInfo()
    act(() => {
      handle(client, 'u1', {
        type: 'conversation.changed',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T09:00:00Z',
        data: { name: '公告栏', topic: null, postPolicy: 'everyone' },
      })
    })
    expect(await screen.findByRole('heading', { level: 1, name: '管理「公告栏」' })).toBeInTheDocument()
    fireEvent.change(within(box).getByLabelText('频道说明'), { target: { value: '说明' } })
    fireEvent.click(within(box).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1))
    expect(patches(fetchMock)[0]).toEqual({ topic: '说明' })
  })

  it('announcementActions: members cannot start a reply or drop files; leaders can reply', async () => {
    const normal = { ...system(2, 'u2', null), body: '下午开会' }
    renderAt('/t/t1/c/c1', backend({ role: 'member', conversation: channel({ postPolicy: 'leaders' }), messages: [normal] }))
    expect(await screen.findByText('下午开会')).toBeInTheDocument()
    // 能加表情，但「更多」菜单里没有「回复」
    hoverMessages()
    expect(screen.getByRole('button', { name: '加表情' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    expect(screen.getByRole('menuitem', { name: '复制' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: '回复' })).not.toBeInTheDocument()

    const convo = document.querySelector('.convo')!
    const file = new File(['hi'], 'a.txt', { type: 'text/plain' })
    const dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' }
    fireEvent.dragEnter(convo, { dataTransfer })
    expect(document.querySelector('.convo-drop')).toBeNull()
    // 不接文件也要拦住浏览器的默认动作，不然浏览器（桌面版也是）会打开这个文件、离开聊天。fireEvent 返回 false 就是拦住了
    expect(fireEvent.dragOver(convo, { dataTransfer })).toBe(false)
    expect(dataTransfer.dropEffect).toBe('none')
    expect(fireEvent.drop(convo, { dataTransfer })).toBe(false)
    expect(useAttachmentDrafts.getState().byConversation.c1 ?? []).toHaveLength(0)
    expect(document.querySelector('.convo-drop')).toBeNull()
  })

  it('dragging a video out of a message puts the video itself in the composer, not its cover', async () => {
    const video = {
      id: 'v1', fileName: 'clip.mp4', mimeType: 'video/mp4', size: 3, width: 720, height: 1280, image: false, thumbnail: true, videoMs: 2000,
    }
    const msg = { ...system(2, 'u1', null), body: '', attachments: [video] }
    const { fetchMock } = renderAt('/t/t1/c/c1', backend({ conversation: channel(), messages: [msg] }))
    const open = await screen.findByRole('button', { name: /clip\.mp4/ })
    // 浏览器拖的是封面图：files 里是那张图。开始拖时记下是哪个附件
    const data = new Map<string, string>()
    const cover = new File(['jpg'], 'thumbnail.jpg', { type: 'image/jpeg' })
    const dataTransfer = {
      get types() { return ['Files', ...data.keys()] },
      files: [cover],
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? '',
      dropEffect: 'none',
      effectAllowed: 'all',
    }
    fireEvent.dragStart(open, { dataTransfer })
    const convo = document.querySelector('.convo')!
    fireEvent.dragEnter(convo, { dataTransfer })
    expect(fireEvent.dragOver(convo, { dataTransfer })).toBe(false)
    expect(fireEvent.drop(convo, { dataTransfer })).toBe(false)
    await waitFor(() => expect(useAttachmentDrafts.getState().byConversation.c1 ?? []).toHaveLength(1))
    const [draft] = useAttachmentDrafts.getState().byConversation.c1
    expect(draft).toMatchObject({ name: 'clip.mp4', type: 'video/mp4' })
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/files/v1')).toBe(true)
  })

  it('announcementActions: leaders keep the reply button', async () => {
    const normal = { ...system(2, 'u2', null), body: '下午开会' }
    renderAt('/t/t1/c/c1', backend({ role: 'admin', conversation: channel({ postPolicy: 'leaders' }), messages: [normal] }))
    expect(await screen.findByText('下午开会')).toBeInTheDocument()
    hoverMessages()
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    expect(screen.getByRole('menuitem', { name: '回复' })).toBeInTheDocument()
  })

  it('mobile: on a phone the title still opens channel info and members see the notice', async () => {
    stubViewport(true)
    renderAt('/t/t1/c/c1', backend({ role: 'member', conversation: channel({ postPolicy: 'leaders' }) }))
    expect(await screen.findByText('只有负责人和频道主能在这里发消息')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(INPUT)).not.toBeInTheDocument()
    const box = await openInfo()
    expect(within(box).getByRole('switch', { name: /只有负责人能发消息/ })).toBeDisabled()
  })

  const lines = [
    system(2, 'u2', { type: 'channel_renamed', name: '公告栏' }),
    system(3, 'u2', { type: 'topic_changed', name: null }),
    system(4, 'u2', { type: 'post_policy_changed', name: null, postPolicy: 'leaders' }),
    system(5, 'u2', { type: 'post_policy_changed', name: null, postPolicy: 'everyone' }),
    system(6, 'u3', { type: 'member_joined', name: null, userId: 'u3' }),
    system(7, 'u4', { type: 'member_left', name: null, userId: 'u4' }),
  ]

  it('systemLines: channel changes and member changes read as plain sentences (zh)', async () => {
    renderAt('/t/t1/c/c1', backend({ messages: lines }))
    expect(await screen.findByText('王芳 把频道名改成了 公告栏')).toBeInTheDocument()
    expect(screen.getByText('王芳 修改了频道说明')).toBeInTheDocument()
    expect(screen.getByText('王芳 打开了公告模式')).toBeInTheDocument()
    expect(screen.getByText('王芳 关闭了公告模式')).toBeInTheDocument()
    expect(screen.getByText('李娜 加入了团队')).toBeInTheDocument()
    // 离开的人已经不在成员列表里：按 id 去查名字
    expect(await screen.findByText('赵六 离开了团队')).toBeInTheDocument()
  })

  it('systemLines: while team members are loading, member lines do not flash 已离开的成员 or look people up', async () => {
    const { fetchMock } = renderAt('/t/t1/c/c1', backend({ messages: [system(6, 'u3', { type: 'member_joined', name: null, userId: 'u3' })] }))
    // 成员列表先不回来
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).startsWith('/api/teams/t1/members')) await gate
      return original(input, init)
    })
    const usersLookups = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/users?ids='))

    expect(await screen.findByRole('button', { name: '综合' })).toBeInTheDocument()
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(screen.queryByText(/已离开的成员/)).not.toBeInTheDocument()
    expect(usersLookups()).toHaveLength(0)

    release()
    expect(await screen.findByText('李娜 加入了团队')).toBeInTheDocument()
    expect(usersLookups()).toHaveLength(0)
  })

  it('systemLines: the same sentences in English', async () => {
    await i18n.changeLanguage('en')
    renderAt('/t/t1/c/c1', backend({ messages: lines, locale: 'en' }))
    expect(await screen.findByText('王芳 renamed the channel to 公告栏')).toBeInTheDocument()
    expect(screen.getByText('王芳 changed the channel description')).toBeInTheDocument()
    expect(screen.getByText('王芳 turned on announcement mode')).toBeInTheDocument()
    expect(screen.getByText('王芳 turned off announcement mode')).toBeInTheDocument()
    expect(screen.getByText('李娜 joined the team')).toBeInTheDocument()
    expect(await screen.findByText('赵六 left the team')).toBeInTheDocument()
  })
})
