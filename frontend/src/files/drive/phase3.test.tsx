import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DriveFolder, DriveItem, LocatedItem, TeamLibrary } from '../../api/drive'
import type { Me } from '../../api/types'
import i18n from '../../i18n'
import { stubViewport } from '../../test/media'
import { renderAt } from '../../test/render'
import { resetUploads } from './uploads'

// 第三期（ADR-0028）：团队文件、频道文件库（上传的人、存进来的标记）、多选（打包下载、移动、删除）、最近打开、搜索里的文件

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
}

const now = new Date().toISOString()
const item = (patch: Partial<DriveItem> & { id: string; name: string }): DriveItem => ({
  folder: false,
  parentId: null,
  mimeType: 'application/pdf',
  size: 1_000_000,
  image: false,
  thumbnail: false,
  childCount: 0,
  ownerId: null,
  channelId: 'c1',
  createdBy: 'u1',
  createdAt: now,
  updatedAt: now,
  shares: [],
  preview: true,
  ...patch,
})

const designs = item({ id: 'd1', name: '设计稿', folder: true, mimeType: null, size: 0, childCount: 3 })
const brief = item({ id: 'f1', name: '需求说明.docx', mimeType: 'application/msword', createdBy: 'u2' })
const sheet = item({ id: 'f2', name: '排期.xlsx', mimeType: 'application/vnd.ms-excel' })
const channel = { id: 'c1', name: '设计', teamId: 't1', teamName: '官网改版' }
const library: DriveFolder = {
  id: null,
  name: null,
  ownerId: null,
  role: 'editor',
  path: [],
  shares: [],
  sharedAbove: false,
  items: [designs, brief, sheet],
  channel,
  people: { u1: 'Ana', u2: '林晓' },
}
const teams: TeamLibrary[] = [
  { id: 't1', name: '官网改版', channels: [{ id: 'c1', name: '设计', count: 3 }], usage: { used: 1_073_741_824, trash: 0, quota: 21_474_836_480 } },
]
const located = (i: DriveItem): LocatedItem => ({ item: i, place: { kind: 'channel', path: [], channel }, openedAt: now })

const hit = {
  messageId: 'm1', conversationId: 'c1', teamId: 't1',
  seq: 3, body: '排期定在下周', senderId: 'u2', fileName: null, createdAt: now,
}

function backend() {
  const state = { calls: [] as string[] }
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (method !== 'GET') state.calls.push(`${method} ${u.pathname}`)
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: 'x' } }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/activity/unread-count') return { status: 200, body: { count: 0 } }
    if (u.pathname === '/api/files/overview') return { status: 200, body: { received: 0, mine: 0, starred: 0, senders: [], conversations: [] } }
    if (u.pathname.startsWith('/api/files')) return { status: 200, body: { files: [], total: 0, nextCursor: null } }
    if (u.pathname === '/api/drive/usage') return { status: 200, body: { used: 0, trash: 0, quota: 5_368_709_120 } }
    if (u.pathname === '/api/drive/teams') return { status: 200, body: teams }
    if (u.pathname === '/api/drive/recent') return { status: 200, body: [located(brief)] }
    if (u.pathname === '/api/drive/channels/c1/items') return { status: 200, body: library }
    if (u.pathname === '/api/drive/search') return { status: 200, body: u.searchParams.get('q') === '排期' ? [located(sheet)] : [] }
    if (u.pathname === '/api/drive/items' && method === 'GET') return { status: 200, body: library }
    if (/^\/api\/drive\/items\/[^/]+$/.test(u.pathname) && method === 'DELETE') return { status: 204 }
    if (/^\/api\/drive\/items\/[^/]+\/opened$/.test(u.pathname)) return { status: 204 }
    if (u.pathname === '/api/drive/shared') return { status: 200, body: [] }
    if (u.pathname === '/api/search') return { status: 200, body: { results: [hit], hasMore: false } }
    if (u.pathname.startsWith('/api/users')) return { status: 200, body: [] }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { state, handler }
}

/** jsdom 里 <dialog> 算隐藏的：按标题找到弹窗 */
const dialogTitled = async (title: string) => (await screen.findByText(title, { selector: 'h2' })).closest('dialog') as HTMLElement
const h = { hidden: true }

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  stubViewport(false)
  resetUploads()
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('team files', () => {
  it('listsTeamsInTheSidebarAndChannelsWithTeamSpace', async () => {
    const { handler } = backend()
    renderAt('/files/team/t1', handler)
    const nav = await screen.findByRole('navigation', { name: '文件分类' })
    expect(await within(nav).findByRole('link', { name: /官网改版/ })).toHaveAttribute('href', '/files/team/t1')
    expect(await screen.findByRole('link', { name: /设计/ })).toHaveAttribute('href', '/files/channel/c1')
    expect(screen.getByRole('img', { name: '团队空间用了 1 GB，一共 20 GB' })).toBeInTheDocument()
    // 地址里的 teamId 不能让外框当成在「团队」里：不出团队列表（线上出过，团队列表和文件左栏挤在一起）
    expect(screen.queryByRole('complementary', { name: '团队' })).not.toBeInTheDocument()
  })

  it('leavesTeamsWithEmptyLibrariesOutOfTheSidebar', async () => {
    const { handler } = backend()
    const empty: TeamLibrary = { id: 't2', name: '市场部', channels: [{ id: 'c9', name: '通用', count: 0 }], usage: { used: 0, trash: 0, quota: 1 } }
    const withEmpty = (url: string, init?: RequestInit) =>
      new URL(url, 'http://x').pathname === '/api/drive/teams' ? { status: 200, body: [...teams, empty] } : handler(url, init)
    const { router } = renderAt('/files', withEmpty)
    const nav = await screen.findByRole('navigation', { name: '文件分类' })
    await within(nav).findByRole('link', { name: /官网改版/ })
    expect(within(nav).queryByRole('link', { name: /市场部/ })).not.toBeInTheDocument()
    // 从频道的「文件」标签进来、正在看这个团队：照样列出来
    await act(() => router.navigate('/files/team/t2'))
    expect(await within(nav).findByRole('link', { name: /市场部/ })).toHaveAttribute('aria-current', 'page')
  })

  it('showsWhoAddedEachChannelFile', async () => {
    const { handler } = backend()
    renderAt('/files/channel/c1', handler)
    const table = await screen.findByRole('table')
    expect(within(table).getByRole('columnheader', { name: '上传的人' })).toBeInTheDocument()
    const rows = within(table).getAllByRole('row')
    expect(rows[2]).toHaveTextContent('林晓')
    expect(rows[3]).toHaveTextContent('Ana')
    const heading = screen.getByRole('heading', { level: 1 })
    expect(within(heading).getByRole('link', { name: '官网改版' })).toHaveAttribute('href', '/files/team/t1')
    // 频道里的文件不单独分享
    expect(within(table).queryByRole('button', { name: /^分享 / })).not.toBeInTheDocument()
  })
})

describe('multi-select', () => {
  it('selectsSeveralAndOffersZipMoveAndDelete', async () => {
    const { handler, state } = backend()
    renderAt('/files/channel/c1', handler)
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('checkbox', { name: '选择 排期.xlsx' }))
    // 删别人传的要团队负责人：只选自己的才有「删除」
    const bar = screen.getByRole('toolbar', { name: '已选 1 项' })
    expect(within(bar).getByRole('link', { name: /打包下载/ })).toHaveAttribute('href', '/api/drive/zip?ids=f2')
    expect(within(bar).getByRole('button', { name: /删除/ })).toBeInTheDocument()

    fireEvent.click(within(table).getByRole('checkbox', { name: '选择 需求说明.docx' }))
    const two = screen.getByRole('toolbar', { name: '已选 2 项' })
    expect(within(two).getByRole('link', { name: /打包下载/ })).toHaveAttribute('href', '/api/drive/zip?ids=f1&ids=f2')
    expect(within(two).queryByRole('button', { name: /删除/ })).not.toBeInTheDocument()
    expect(within(two).getByRole('button', { name: /移动到/ })).toBeInTheDocument()

    fireEvent.click(within(table).getByRole('checkbox', { name: '选择 需求说明.docx' }))
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: /删除/ }))
    const dialog = await dialogTitled('删除「排期.xlsx」？')
    fireEvent.click(within(dialog).getByRole('button', { name: '删除', ...h }))
    await waitFor(() => expect(state.calls).toContain('DELETE /api/drive/items/f2'))
    await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument())
  })

  it('selectAllPicksEveryRow', async () => {
    const { handler } = backend()
    renderAt('/files/channel/c1', handler)
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('checkbox', { name: '全选' }))
    expect(screen.getByRole('toolbar', { name: '已选 3 项' })).toBeInTheDocument()
    expect(within(table).getByRole('checkbox', { name: '全选' })).toHaveAttribute('aria-checked', 'true')
  })
})

describe('preview, recent and search', () => {
  it('opensAnOfficeFileStraightInTheEditorAndClosesWithBack', async () => {
    const { handler, state } = backend()
    const h = { hidden: true }
    let locked: string | null = null
    let version = 1
    renderAt('/files/channel/c1', (url, init) => {
      if (/\/editor$/.test(url)) return { status: 200, body: { url: 'https://office.k.example', config: { token: 'x' }, locked } }
      if (/\/versions$/.test(url)) {
        const one = (number: number, current: boolean) => ({ id: current ? null : `v${number}`, number, current, by: null, byName: null, at: '2026-12-01T00:00:00Z', size: 9, mimeType: 'x' })
        const versions = [one(version, true), ...(version > 1 ? [one(version - 1, false)] : [])]
        return { status: 200, body: { itemId: 'f1', name: '需求说明.docx', current: version, versions, bytes: 9, canEdit: true, canEditOnline: true, keep: 20, keepDays: 90 } }
      }
      if (/\/restore$/.test(url)) {
        state.calls.push('restore')
        return { status: 200, body: {} }
      }
      return handler(url, init)
    })
    const table = await screen.findByRole('table')
    const open = async () => {
      fireEvent.click(within(table).getByRole('button', { name: '打开 需求说明.docx', ...h }))
      const viewer = document.querySelector('dialog.drive-preview') as HTMLElement
      const frame = await waitFor(() => {
        const found = viewer.querySelector('iframe')
        expect(found).not.toBeNull()
        return found!
      })
      const post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
      const say = (type: string, value?: unknown) =>
        act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type, value }, origin: 'https://office.k.example', source: frame.contentWindow })))
      say('office:ready')
      say('office:opened')
      return { viewer, frame, post, say }
    }

    // 点开就是编辑器：没有「编辑」「完成」，标题下面写存好了没有
    let now = await open()
    expect(within(now.viewer).getByText('已保存')).toBeInTheDocument()
    expect(within(now.viewer).queryByRole('button', { name: '编辑', ...h })).not.toBeInTheDocument()
    expect(within(now.viewer).queryByRole('button', { name: '完成', ...h })).not.toBeInTheDocument()
    now.say('office:dirty', true)
    expect(within(now.viewer).getByText('正在保存…')).toBeInTheDocument()
    now.say('office:dirty', false)

    // 恢复旧版本：先关编辑器、等刚改的存成新的一版，再恢复，然后重新打开
    version = 2
    fireEvent.click(within(now.viewer).getByRole('button', { name: '版本历史', ...h }))
    version = 3
    fireEvent.click(await within(now.viewer).findByRole('button', { name: /恢复成这一版/, ...h }))
    await waitFor(() => expect(now.post).toHaveBeenLastCalledWith({ type: 'office:finish' }, 'https://office.k.example'))
    expect(state.calls).not.toContain('restore')
    now.say('office:finishing')
    version = 4
    await waitFor(() => expect(state.calls).toContain('restore'), { timeout: 5000 })
    await waitFor(() => expect(now.viewer.querySelector('iframe')).not.toBeNull())
    // 还没读好时点返回：马上关
    fireEvent.click(within(now.viewer).getByRole('button', { name: '返回', ...h }))
    expect(document.querySelector('dialog.drive-preview')).toBeNull()

    // 点返回：正在打的先算打完，再关
    now = await open()
    fireEvent.click(within(now.viewer).getByRole('button', { name: '返回', ...h }))
    await waitFor(() => expect(now.post).toHaveBeenLastCalledWith({ type: 'office:finish' }, 'https://office.k.example'))
    now.say('office:finishing')
    await waitFor(() => expect(document.querySelector('dialog.drive-preview')).toBeNull())

    // 没有编辑权限：同一个编辑器，写明只能看
    locked = 'viewer'
    now = await open()
    expect(within(now.viewer).getByText('你只能看，不能改')).toBeInTheDocument()
  }, 15_000)

  it('onAPhoneTheHeaderHasUndoAndTheMenuTalksToTheEditor', async () => {
    stubViewport(true)
    const { handler } = backend()
    const h = { hidden: true }
    renderAt('/files/channel/c1', (url, init) =>
      /\/editor$/.test(url) ? { status: 200, body: { url: 'https://office.k.example', config: { token: 'x' }, locked: null } } : handler(url, init))
    fireEvent.click((await screen.findAllByRole('button', { name: /需求说明\.docx/ }))[0])
    const viewer = await waitFor(() => {
      const found = document.querySelector('dialog.drive-preview') as HTMLElement
      expect(found?.querySelector('iframe')).not.toBeNull()
      return found
    })
    const frame = viewer.querySelector('iframe')!
    const post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
    const say = (type: string, value?: unknown) =>
      act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type, value }, origin: 'https://office.k.example', source: frame.contentWindow })))
    say('office:ready')
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'office:open', phone: { asks: ['comments', 'send'] } }), 'https://office.k.example')
    say('office:opened')
    // Word 先是看：没有撤销；点了「编辑」才有，能撤销了才点得动
    expect(within(viewer).queryByRole('button', { name: '撤销', ...h })).not.toBeInTheDocument()
    say('office:phone', { editing: true })
    expect(within(viewer).getByRole('button', { name: '撤销', ...h })).toBeDisabled()
    say('office:phone', { undo: true })
    fireEvent.click(within(viewer).getByRole('button', { name: '撤销', ...h }))
    expect(post).toHaveBeenLastCalledWith({ type: 'office:do', value: 'undo' }, 'https://office.k.example')
    // ⋯ 从下面升起：查找交给编辑器
    fireEvent.click(within(viewer).getByRole('button', { name: '更多操作', ...h }))
    fireEvent.click(await within(viewer).findByRole('button', { name: '查找', ...h }))
    expect(post).toHaveBeenLastCalledWith({ type: 'office:do', value: 'find' }, 'https://office.k.example')
    // 底部那一排的「评论」交回来
    say('office:ask', 'comments')
    expect(await within(viewer).findByPlaceholderText(/写点什么/)).toBeInTheDocument()
  })

  it('fallsBackToThePreviewWhenThereIsNoEditor', async () => {
    const { handler, state } = backend()
    renderAt('/files/channel/c1', (url, init) =>
      /\/editor$/.test(url) ? { status: 503, body: { code: 'editing_unavailable' } } : handler(url, init))
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '打开 需求说明.docx' }))
    const viewer = document.querySelector('dialog.drive-preview') as HTMLElement
    expect(viewer).toHaveAttribute('open')
    expect(await within(viewer).findByText(/只能看不能改/)).toBeInTheDocument()
    expect(within(viewer).getByText('第 1 / 2 个文件')).toBeInTheDocument()
    await waitFor(() => expect(state.calls).toContain('POST /api/drive/items/f1/opened'))
    // → 下一个文件
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(await within(viewer).findByText('第 2 / 2 个文件')).toBeInTheDocument()
    expect(within(viewer).getByText('排期.xlsx')).toBeInTheDocument()
  })

  it('showsRecentlyOpenedOnTheFilesHome', async () => {
    const { handler } = backend()
    renderAt('/files', handler)
    const recent = await screen.findByRole('region', { name: '最近打开' })
    expect(within(recent).getByText('需求说明.docx')).toBeInTheDocument()
    expect(within(recent).getByText('官网改版 › #设计')).toBeInTheDocument()
  })

  it('findsDriveFilesByNameOnTheSearchPage', async () => {
    const { handler } = backend()
    renderAt('/search?q=排期', handler)
    const group = await screen.findByRole('region', { name: '文件' })
    expect(within(group).getByRole('button', { name: /排期\.xlsx/ })).toHaveTextContent('官网改版 › #设计')
    // 消息那边也要正常显示，不能出错
    expect(await screen.findByText(/定在下周/)).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
  })
})
