import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { myPresenceKey, type PresenceChoice, type PresenceMap } from '../api/conversations'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { setDetailsOpen } from './detailsPanelState'

const people = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: '王芳', email: 'wang@kunzz.example', avatarUrl: null, active: true },
  { id: 'u3', displayName: '李明', email: 'li@kunzz.example', avatarUrl: null, active: true },
]
const group = {
  id: 'g1', teamId: null, type: 'group', name: '项目组', topic: null, isPrivate: false, isDefault: false,
  lastSeq: 0, lastReadSeq: 0, unreadCount: 0, lastMessageAt: null, memberIds: ['u1', 'u2', 'u3'], mentionCount: 0,
  pinned: false, pinPosition: null, recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone', iconUrl: null, ownerId: 'u3',
}

/** 我是 u1。online 是服务器给的在线名单，chosen 是我自己设的状态 */
function open(path: string, online: PresenceMap, chosen: PresenceChoice) {
  return renderAt(path, (url) => {
    const u = new URL(url, 'http://x')
    if (url === '/api/me') {
      return {
        status: 200,
        body: {
          id: 'u1', email: 'ana@kunzz.example', displayName: 'Ana', companyName: 'K', role: 'employee',
          locale: 'zh-CN', theme: 'system', policyAccepted: true, avatarUrl: null,
        },
      }
    }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [group] }
    if (u.pathname === '/api/users') return { status: 200, body: people }
    if (url === '/api/presence/status') return { status: 200, body: online }
    if (url === '/api/me/presence') return { status: 200, body: { status: chosen } }
    if (url.includes('/messages')) return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    return { status: 404, body: { code: 'unknown' } }
  })
}

const rows = () => [...document.querySelectorAll('.members-row')].map((row) => row.querySelector('.members-row-text')!.textContent)

/**
 * 在线名单常常在自己的连接登记好之前就拉了，里面没有自己；自己后来变了，服务器也不会推给自己。
 * 所以自己那一项不看名单，按自己设的状态算
 */
describe('my own presence where members are listed', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    setDetailsOpen(true)
    // jsdom 没有 showModal
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
  })
  afterEach(() => vi.unstubAllGlobals())

  it('just opened the page: I count as online and my row is not among the offline ones', async () => {
    open('/chat/c/g1', { u2: 'online' }, 'auto')
    expect(await screen.findByText('3 人 · 2 人在线')).toBeInTheDocument()
    await waitFor(() => expect(rows()).toEqual(['李明离线', 'Ana（你）', '王芳']))
    const mine = screen.getByText('Ana（你）').closest('.members-row')!
    expect(mine).not.toHaveClass('is-offline')
    // 点开自己的资料卡，说的也一样
    fireEvent.click(mine)
    await waitFor(() => expect(document.querySelector('.person-card-status')).toHaveTextContent('在线'))
  })

  it('a status I chose shows as chosen, whatever the list said when it was fetched', async () => {
    const { client } = open('/chat/c/g1', { u1: 'online', u2: 'online' }, 'offline')
    expect(await screen.findByText('3 人 · 1 人在线')).toBeInTheDocument()
    await waitFor(() => expect(rows()).toEqual(['李明离线', '王芳', 'Ana（你）离线']))

    // 换成别的（也可能是在别的设备上换的）：马上跟着变
    act(() => void client.setQueryData(myPresenceKey, 'busy'))
    expect(await screen.findByText('3 人 · 2 人在线')).toBeInTheDocument()
    expect(rows()).toEqual(['李明离线', '王芳', 'Ana（你）忙碌'])
  })

  it('the group info page says the same', async () => {
    open('/chat/c/g1/info', { u2: 'online' }, 'auto')
    const mine = (await screen.findByText(/^Ana/, { selector: '.group-member-name' })).closest('.group-member') as HTMLElement
    await waitFor(() => expect(mine.querySelector('.presence-dot')).toHaveClass('is-online'))
    expect(within(mine).getByText('在线')).toBeInTheDocument()
  })
})
