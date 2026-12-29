import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Team } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { canManageTopic, canOpenSubtopic, outsideChannels } from './listRules'
import { conversationTitle } from './names'

// 话题、工作组里的子话题（ADR-0037）：列表缩进、收起时未读加到上一级、新建、顶部、谁能开谁能管

const conv = (id: string, name: string, patch: Partial<Conversation> = {}): Conversation => ({
  id, teamId: 't1', type: 'channel', name, topic: null, isPrivate: true, isDefault: false, lastSeq: 1, lastReadSeq: 1,
  unreadCount: 0, lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false, pinPosition: null,
  recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone', createdBy: 'boss', ...patch,
})
const under = { parentId: 'c1', parentName: 'Report', channelId: 'c1', channelName: 'Report' }
const inGroup = { parentId: 'w1', parentName: 'Marketing', channelId: 'c1', channelName: 'Report', parentWorkgroup: true }
const report = conv('c1', 'Report')
const marketing = conv('w1', 'Marketing', { ...under, workgroup: true })
const weekly = conv('s1', '周报', { ...inGroup, unreadCount: 3, lastSeq: 4 })
const ads = conv('s2', '素材', { ...inGroup, unreadCount: 2, lastSeq: 3 })
const event = conv('p1', '活动', under)

function open(path: string, patch: (server: Conversation[]) => void = () => undefined) {
  const server = [report, marketing, weekly, ads, event].map((c) => ({ ...c }))
  patch(server)
  return renderAt(path, (url, init) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') {
      return {
        status: 200,
        body: {
          id: 'u1', email: 'ana@kunzz.example', displayName: 'Ana', companyName: 'K', role: 'employee', locale: 'zh-CN',
          theme: 'system', policyAccepted: true, avatarUrl: null,
        },
      }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'IT', role: 'member', memberCount: 2 }] }
    if (url === '/api/conversations/w1/topics' && method === 'POST') {
      return { status: 201, body: conv('s3', (JSON.parse(init!.body as string) as { name: string }).name, inGroup) }
    }
    if (url.startsWith('/api/teams/t1/conversations')) return { status: 200, body: server }
    if (url.startsWith('/api/teams/t1/members') || url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    const one = server.find((c) => url === `/api/conversations/${c.id}`)
    return one ? { status: 200, body: one } : { status: 404, body: { code: 'unknown' } }
  })
}

const row = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('.topic-item')].find((a) => a.querySelector('.topic-name')?.firstChild?.textContent === name)

describe('子话题', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    localStorage.clear()
    stubViewport(false)
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
  })
  afterEach(() => vi.unstubAllGlobals())

  it('挂在工作组下面；收起后未读加到工作组上，收起频道时也算进去', async () => {
    open('/t/t1/c/c1')
    const branch = await screen.findByRole('list', { name: '「Marketing」的子话题' })
    expect(within(branch).getAllByRole('link')).toHaveLength(2)
    // 频道下面那一级只有工作组和话题
    expect(row('Marketing')?.closest('ul')).not.toBe(branch)
    expect(row('Marketing')?.querySelector('.convo-badge')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '收起「Marketing」的子话题' }))
    expect(screen.queryByRole('list', { name: '「Marketing」的子话题' })).not.toBeInTheDocument()
    expect(row('Marketing')?.querySelector('.convo-badge')?.textContent).toMatch(/^5/)

    fireEvent.click(screen.getByRole('button', { name: '收起 # Report 的话题' }))
    const channelRow = document.querySelector('.team-channels .is-heading .convo-item')
    expect(channelRow?.querySelector('.convo-badge')?.textContent).toMatch(/^5/)
    // 只是下面的有新消息：频道的名字不变亮，数字照样写
    expect(channelRow).not.toHaveClass('is-unread')
  })

  it('没设图标：频道是名字的首字（不算进名字的文字里），话题是气泡，工作组是两个人；点频道名照样打开频道', async () => {
    open('/t/t1/c/p1')
    await screen.findByRole('list', { name: '「Marketing」的子话题' })
    const channelRow = document.querySelector('.team-channels .is-heading > .convo-item')
    expect(channelRow?.querySelector('.channel-letter')).toHaveAttribute('data-letter', 'R')
    expect(channelRow?.textContent).toBe('Report')
    expect(channelRow).toHaveAttribute('href', '/t/t1/c/c1')
    const drawing = (name: string) => row(name)?.querySelector('.topic-icon svg')?.innerHTML
    expect(drawing('活动')).toBeTruthy()
    expect(drawing('Marketing')).toBeTruthy()
    expect(drawing('活动')).not.toBe(drawing('Marketing'))
    expect(document.querySelector('.team-channels')?.innerHTML).not.toContain('M5 9h15M4 15h15')
  })

  it('频道顶部「话题」按钮和名单的未读，把子话题的也算进去', async () => {
    open('/t/t1/c/c1')
    const button = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.convo-topics')
      expect(el?.querySelector('.convo-topics-unread')).toHaveTextContent('5')
      return el!
    })
    fireEvent.click(button)
    expect(await screen.findByRole('menuitem', { name: 'Marketing (5)' })).toBeInTheDocument()
  })

  it('工作组里的普通成员点 ⋯ 新建子话题，只填名字', async () => {
    const { fetchMock } = open('/t/t1/c/c1')
    const row = (await screen.findByRole('link', { name: /^Marketing/ })).closest('li')!
    fireEvent.click(row.querySelector(':scope > .convo-more')!)
    fireEvent.click(await screen.findByRole('menuitem', { name: '新子话题' }))
    const dialog = await screen.findByRole('dialog', { name: '在「Marketing」里新建子话题' })
    expect(dialog).toHaveTextContent('频道里的其他人看不到')
    fireEvent.change(within(dialog).getByLabelText('子话题名'), { target: { value: '预算' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '新建子话题' }))
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url) === '/api/conversations/w1/topics')
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({ name: '预算' })
    })
  })

  it('打开子话题：顶部只写自己的名字；上一级关闭了不能发言', async () => {
    open('/t/t1/c/s1', (server) => {
      server[1].closed = true
      // 自己开的子话题，上一级关了也一样不能发
      server[2].createdBy = 'u1'
    })
    const head = (await screen.findByRole('heading', { level: 1, name: '周报' })).closest('header')!
    expect(head).not.toHaveTextContent('Report')
    expect(head).not.toHaveTextContent('Marketing')
    expect(await screen.findByText('「Marketing」已关闭，里面的子话题也不能发言。')).toBeInTheDocument()
  })

  it('只在工作组里、不在频道里：频道是一行点不开的标题，团队负责人也管不了', async () => {
    open('/t/t1/c/w1', (server) => {
      // 频道和话题看不到，只剩工作组和里面的子话题
      server.splice(4, 1)
      server.splice(0, 1)
    })
    const list = await screen.findByRole('list', { name: '只加入了工作组的频道' })
    expect(list.querySelector('.is-outside')).toHaveTextContent('Report')
    expect(within(list).queryByRole('link', { name: /^Report/ })).toBeNull()
    expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/t/t1/c/w1', '/t/t1/c/s1', '/t/t1/c/s2'])
    fireEvent.click(within(list).getByRole('button', { name: '收起 # Report 的话题' }))
    expect(within(list).queryAllByRole('link')).toHaveLength(0)
    expect(list.querySelector('.convo-badge')?.textContent).toMatch(/^5/)

    const [outside] = outsideChannels([marketing, weekly])
    const leader = { id: 't1', name: 'IT', role: 'admin' } as Team
    expect(canManageTopic(marketing, outside, leader, { id: 'u1', role: 'superadmin' })).toBe(false)
    expect(outsideChannels([report, marketing, weekly])).toEqual([])
  })

  it('谁能开、谁能管，和服务器一样；名字三段都写', () => {
    const team = { id: 't1', name: 'IT', role: 'member' } as Team
    const amy = { id: 'amy', role: 'employee' }
    const boss = { id: 'boss', role: 'employee' }
    // 工作组里的人都能开；话题跟频道的设置；关闭了只有能管的人能开；子话题里不能再开
    const owned = { ...report, memberIds: ['boss', 'amy', 'cara'] }
    const managersOnly = { ...owned, topicPolicy: 'managers' as const }
    expect(canOpenSubtopic(marketing, managersOnly, team, amy)).toBe(true)
    expect(canOpenSubtopic(event, report, team, amy)).toBe(true)
    expect(canOpenSubtopic(event, managersOnly, team, amy)).toBe(false)
    expect(canOpenSubtopic({ ...marketing, closed: true }, report, team, amy)).toBe(false)
    expect(canOpenSubtopic({ ...marketing, closed: true }, owned, team, boss)).toBe(true)
    expect(canOpenSubtopic(weekly, marketing, team, boss)).toBe(false)
    // 开它的人、频道主能管；工作组的开启人转让频道以后不能
    const amys = { ...weekly, createdBy: 'amy' }
    expect(canManageTopic(amys, marketing, team, amy, report)).toBe(true)
    expect(canManageTopic(amys, marketing, team, boss, owned)).toBe(true)
    expect(canManageTopic(weekly, marketing, team, amy, report)).toBe(false)
    expect(canManageTopic(amys, marketing, team, boss, { ...owned, createdBy: 'cara' })).toBe(false)
    // 开上一级话题的人也能管里面的子话题
    const venue = conv('s9', '场地', { ...under, parentId: 'p1', parentName: '活动' })
    expect(canManageTopic(venue, { ...event, createdBy: 'amy' }, team, amy, report)).toBe(true)

    expect(conversationTitle(weekly, new Map(), 'u1', i18n.t)).toBe('Report › Marketing › 周报')
    expect(conversationTitle(marketing, new Map(), 'u1', i18n.t)).toBe('Report › Marketing')
  })
})
