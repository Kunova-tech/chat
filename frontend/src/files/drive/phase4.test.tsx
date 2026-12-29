import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminDriveUsage, DriveComments, DriveFolder, DriveItem, VersionHistory } from '../../api/drive'
import type { Me, Message } from '../../api/types'
import { previewOf } from '../../chat/lastMessage'
import i18n from '../../i18n'
import { stubViewport } from '../../test/media'
import { renderAt } from '../../test/render'
import { resetUploads } from './uploads'

// 第四期（ADR-0029）：同名上传问传成新版本还是另存、版本历史、评论、收藏、管理员的「空间」页、频道里的更新提醒

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'superadmin',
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
  version: 1,
  comments: 0,
  starred: false,
  ...patch,
})

const brief = item({ id: 'f1', name: '需求说明.pdf', version: 3, comments: 2, starred: true, createdBy: 'u2' })
const sheet = item({ id: 'f2', name: '排期.xlsx', mimeType: 'application/vnd.ms-excel', preview: false })
const channel = { id: 'c1', name: '设计', teamId: 't1', teamName: '官网改版' }
const library = (role: 'owner' | 'editor'): DriveFolder => ({
  id: null,
  name: null,
  ownerId: null,
  role,
  path: [],
  shares: [],
  sharedAbove: false,
  items: [brief, sheet],
  channel,
  people: { u1: 'Ana', u2: '林晓' },
  notices: true,
})

const history: VersionHistory = {
  itemId: 'f1',
  name: '需求说明.pdf',
  current: 3,
  versions: [
    { id: null, number: 3, current: true, by: 'u2', byName: '林晓', at: now, note: '改了报价', size: 1_000_000, mimeType: 'application/pdf' },
    { id: 'v2', number: 2, current: false, by: 'u1', byName: 'Ana', at: now, note: null, size: 900_000, mimeType: 'application/pdf' },
  ],
  bytes: 1_900_000,
  canEdit: true,
  canEditOnline: false,
  keep: 20,
  keepDays: 90,
}

const comments: DriveComments = {
  itemId: 'f1',
  open: 1,
  comments: [
    {
      id: 'k1',
      author: { id: 'u2', name: '林晓' },
      body: '@Ana 第二页的价格对一下',
      mentions: [{ id: 'u1', name: 'Ana' }],
      page: 2,
      createdAt: now,
      resolved: false,
      canResolve: true,
      canDelete: false,
      replies: [],
    },
    {
      id: 'k2',
      author: { id: 'u1', name: 'Ana' },
      body: '标题换个说法',
      mentions: [],
      createdAt: now,
      resolved: true,
      resolvedBy: { id: 'u1', name: 'Ana' },
      canResolve: true,
      canDelete: true,
      replies: [],
    },
  ],
}

const usage: AdminDriveUsage = {
  personal: 3_000_000_000,
  people: 2,
  peopleNearlyFull: 1,
  channel: 10_000_000_000,
  teams: 1,
  teamsNearlyFull: 0,
  trashAndVersions: 500_000_000,
  nearlyFull: 0.9,
  rows: [
    { type: 'user', id: 'u2', name: '林晓', detail: '设计部', channels: 0, used: 4_900_000_000, quota: 5_000_000_000, custom: false },
    { type: 'team', id: 't1', name: '官网改版', detail: null, channels: 3, used: 10_000_000_000, quota: 20_000_000_000, custom: true },
    { type: 'user', id: 'u3', name: '王明', detail: null, channels: 0, used: 100, quota: 5_000_000_000, custom: false },
  ],
}

function backend(role: 'owner' | 'editor' = 'editor') {
  const state = { calls: [] as string[], bodies: [] as unknown[] }
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (method !== 'GET') {
      state.calls.push(`${method} ${u.pathname}`)
      state.bodies.push(init?.body ? JSON.parse(String(init.body)) : null)
    }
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
    if (u.pathname === '/api/drive/teams') return { status: 200, body: [] }
    if (u.pathname === '/api/drive/recent') return { status: 200, body: [] }
    if (u.pathname === '/api/drive/starred') return { status: 200, body: [{ item: brief, place: { kind: 'channel', path: [], channel } }] }
    if (u.pathname === '/api/drive/channels/c1/items') return { status: 200, body: library(role) }
    if (u.pathname === '/api/drive/channels/c1/notices') return { status: 204 }
    if (u.pathname === '/api/drive/items/f1/versions') return { status: 200, body: history }
    if (u.pathname === '/api/drive/items/f1/versions/v2/restore') return { status: 200, body: brief }
    if (u.pathname === '/api/drive/items/f1/comments' && method === 'GET') return { status: 200, body: comments }
    if (u.pathname === '/api/drive/items/f1/comments') return { status: 201, body: comments.comments[0] }
    if (/^\/api\/drive\/items\/f1\/comments\/k\d\/resolved$/.test(u.pathname)) return { status: 204 }
    if (/^\/api\/drive\/items\/[^/]+\/star$/.test(u.pathname)) return { status: 204 }
    if (/^\/api\/drive\/items\/[^/]+\/opened$/.test(u.pathname)) return { status: 204 }
    if (u.pathname === '/api/drive/shared') return { status: 200, body: [] }
    if (u.pathname === '/api/drive/share-targets') return { status: 200, body: { people: [], departments: [], teams: [] } }
    if (u.pathname === '/api/admin/drive-usage') return { status: 200, body: usage }
    if (u.pathname.startsWith('/api/admin/drive-quotas/')) return { status: 200, body: { used: 4_900_000_000, trash: 0, quota: 5_000_000_000 } }
    if (u.pathname === '/api/admin/employees') return { status: 200, body: [] }
    if (u.pathname === '/api/admin/departments') return { status: 200, body: [] }
    if (u.pathname === '/api/admin/teams') return { status: 200, body: [] }
    if (u.pathname === '/api/admin/stats') return { status: 200, body: { employees: 0, online: 0, teams: 0, messagesToday: 0 } }
    if (u.pathname === '/api/search') return { status: 200, body: { hits: [], nextCursor: null } }
    if (u.pathname.startsWith('/api/users')) return { status: 200, body: [] }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { state, handler }
}

/** jsdom 里 <dialog> 算隐藏的：按标题找到弹窗 */
const dialogTitled = async (title: string) => (await screen.findByText(title, { selector: 'h2' })).closest('dialog') as HTMLElement
const h = { hidden: true }
const viewer = () => document.querySelector('dialog.drive-preview') as HTMLElement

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

describe('list tags and stars', () => {
  it('showsVersionCommentsAndStarNextToTheName', async () => {
    const { handler, state } = backend()
    renderAt('/files/channel/c1', handler)
    const table = await screen.findByRole('table')
    const row = within(table).getAllByRole('row')[1]
    expect(row).toHaveTextContent('第 3 版')
    expect(within(row).getByLabelText('评论 2')).toBeInTheDocument()
    expect(within(row).getByRole('img', { name: '已收藏' })).toBeInTheDocument()

    // 「更多」里取消收藏、版本历史、评论
    fireEvent.click(within(row).getByRole('button', { name: '需求说明.pdf 的更多操作' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '版本历史' })).toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '取消收藏' }))
    await waitFor(() => expect(state.calls).toContain('DELETE /api/drive/items/f1/star'))
  })

  it('listsStarredDriveFilesOnTheStarredPage', async () => {
    const { handler } = backend()
    renderAt('/files/starred', handler)
    const starred = await screen.findByRole('region', { name: '收藏的网盘文件' })
    expect(within(starred).getByText('需求说明.pdf')).toBeInTheDocument()
    expect(within(starred).getByText('官网改版 › #设计')).toBeInTheDocument()
  })
})

describe('version history', () => {
  it('opensHistoryFromTheMenuAndRestoresAnOlderVersion', async () => {
    const { handler, state } = backend()
    renderAt('/files/channel/c1', handler)
    const table = await screen.findByRole('table')
    // 不能预览的文件也能看版本历史
    fireEvent.click(within(table).getByRole('button', { name: '需求说明.pdf 的更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '版本历史' }))
    const side = await within(viewer()).findByRole('complementary', { name: '版本历史', ...h })
    expect(await within(side).findByText('改了报价')).toBeInTheDocument()
    expect(within(side).getByText('需求说明.pdf · 1 个旧版本')).toBeInTheDocument()
    expect(within(side).getByText(/最多留 20 个版本，替换下来 90 天后删掉/)).toBeInTheDocument()

    // 看旧版本：上面一条提示，能回到最新版
    fireEvent.click(within(side).getByRole('button', { name: /查看/, ...h }))
    expect(within(viewer()).getByText('正在看第 2 版（旧版本）')).toBeInTheDocument()
    fireEvent.click(within(viewer()).getAllByRole('button', { name: /回到最新版/, ...h })[0])
    expect(within(viewer()).queryByText('正在看第 2 版（旧版本）')).not.toBeInTheDocument()

    fireEvent.click(within(side).getByRole('button', { name: /恢复成这一版/, ...h }))
    await waitFor(() => expect(state.calls).toContain('POST /api/drive/items/f1/versions/v2/restore'))
  })

  it('editsAFileOnThePageAndShowsTheNewVersion', async () => {
    const { handler, state } = backend()
    let current = 3
    renderAt('/files/channel/c1', (url, init) => {
      if (url === '/api/drive/items/f1/versions') return { status: 200, body: { ...history, current, canEditOnline: true } }
      if (url === '/api/drive/items/f1/editor') {
        state.calls.push('open editor')
        return { status: 200, body: { url: 'https://office.k.example', config: { token: 'signed' } } }
      }
      return handler(url, init)
    })
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '需求说明.pdf 的更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '版本历史' }))
    fireEvent.click(await within(viewer()).findByRole('button', { name: '编辑', ...h }))
    // 编辑时占满：右边那一栏、分享这些先收起来，左右键不换文件
    expect(within(viewer()).queryByRole('complementary', h)).not.toBeInTheDocument()
    expect(within(viewer()).queryByRole('button', { name: '发到聊天', ...h })).not.toBeInTheDocument()
    const frame = await waitFor(() => {
      const found = viewer().querySelector('iframe')
      expect(found).not.toBeNull()
      return found!
    })
    expect(state.calls).toContain('open editor')
    const post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
    const say = (type: string, value?: unknown) =>
      act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type, value }, origin: 'https://office.k.example', source: frame.contentWindow })))
    say('office:ready')
    say('office:app')
    expect(within(viewer()).queryByText('正在打开编辑器')).not.toBeInTheDocument()
    say('office:opened')
    say('office:dirty', true)
    say('office:dirty', false)
    // Esc 是「完成」，不是直接关掉
    fireEvent(viewer(), new Event('cancel', { cancelable: true }))
    await waitFor(() => expect(post).toHaveBeenLastCalledWith({ type: 'office:finish' }, 'https://office.k.example'))
    current = 4
    say('office:finishing')
    expect(await within(viewer()).findByText('已存成第 4 版', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(viewer().querySelector('iframe')).toBeNull()
  })

  it('rejectsADifferentKindOfFileAsANewVersion', async () => {
    const { handler } = backend()
    renderAt('/files/channel/c1', handler)
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '需求说明.pdf 的更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '版本历史' }))
    const side = await within(viewer()).findByRole('complementary', { name: '版本历史', ...h })
    await within(side).findByText('改了报价')
    fireEvent.change(within(side).getByTestId('version-file-input'), { target: { files: [new File(['x'], 'a.docx')] } })
    expect(await within(side).findByText(/新版本要和原来的文件是同一种/)).toBeInTheDocument()
  })
})

describe('comments', () => {
  it('showsOpenCommentsAndSendsANewOneOnThePage', async () => {
    const { handler, state } = backend()
    renderAt('/files/channel/c1', handler)
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '需求说明.pdf 的更多操作' }))
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '评论' }))
    const side = await within(viewer()).findByRole('complementary', { name: '评论', ...h })
    expect(await within(side).findByText('1 条没解决')).toBeInTheDocument()
    expect(within(side).getByText('第 2 页')).toBeInTheDocument()
    // 已解决的先收起来
    expect(within(side).queryByText('标题换个说法')).not.toBeInTheDocument()
    fireEvent.click(within(side).getByRole('button', { name: '显示已解决的（1）', ...h }))
    expect(within(side).getByText('标题换个说法')).toBeInTheDocument()

    fireEvent.click(within(side).getByRole('button', { name: '解决', ...h }))
    await waitFor(() => expect(state.calls).toContain('PUT /api/drive/items/f1/comments/k1/resolved'))

    const box = within(side).getByRole('textbox', { name: '写评论', ...h })
    fireEvent.change(box, { target: { value: '收到' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(state.calls).toContain('POST /api/drive/items/f1/comments'))
    const sent = state.bodies[state.calls.indexOf('POST /api/drive/items/f1/comments')] as { body: string }
    expect(sent.body).toBe('收到')
  })
})

describe('same name upload', () => {
  it('asksWhetherToUploadAsANewVersion', async () => {
    const sent: string[] = []
    class FakeXhr {
      upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
      onload?: () => void
      status = 0
      responseText = ''
      withCredentials = false
      url = ''
      open(_method: string, url: string) {
        this.url = url
      }
      setRequestHeader() {}
      send() {
        sent.push(this.url)
        setTimeout(() => {
          this.status = 201
          this.responseText = JSON.stringify(brief)
          this.onload?.()
        }, 0)
      }
      abort() {}
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const { handler } = backend()
    renderAt('/files/channel/c1', handler)
    await screen.findByRole('table')
    fireEvent.change(screen.getByTestId('drive-file-input'), { target: { files: [new File(['x'], '需求说明.pdf')] } })
    const ask = await dialogTitled('已经有「需求说明.pdf」了')
    expect(within(ask).getByRole('button', { name: '另存为「需求说明 (1).pdf」', ...h })).toBeInTheDocument()
    fireEvent.change(within(ask).getByRole('textbox', h), { target: { value: '改了报价' } })
    fireEvent.click(within(ask).getByRole('button', { name: '传成第 4 版', ...h }))
    await waitFor(() => expect(sent).toEqual([`/api/drive/items/f1/versions?note=${encodeURIComponent('改了报价').replace(/%20/g, '+')}`]))
  })
})

describe('channel notices', () => {
  it('letsTheTeamOwnerTurnOffFileUpdateNotices', async () => {
    const { handler, state } = backend('owner')
    renderAt('/files/channel/c1', handler)
    const toggle = await screen.findByRole('switch', { name: '文件更新提醒' })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    await waitFor(() => expect(state.calls).toContain('PUT /api/drive/channels/c1/notices'))
  })

  it('showsTheSwitchDisabledForOthers', async () => {
    const { handler } = backend('editor')
    renderAt('/files/channel/c1', handler)
    expect(await screen.findByRole('switch', { name: '文件更新提醒' })).toBeDisabled()
  })

  it('previewsAFileNoticeAsTheFileName', () => {
    const message = {
      id: 'm1',
      seq: 5,
      senderId: 'u2',
      body: '',
      attachments: [],
      deletedAt: null,
      systemEvent: {
        type: 'file_updated',
        name: '需求说明.pdf',
        file: { itemId: 'f1', name: '需求说明.pdf', version: 4, added: false, changes: 1, files: 1 },
      },
    } as unknown as Message
    expect(previewOf(message)).toEqual({ seq: 5, senderId: 'u2', kind: 'file', text: '需求说明.pdf' })
  })
})

describe('admin storage', () => {
  it('listsUsageFullestFirstAndFiltersNearlyFull', async () => {
    // 手机上是表格加「调整」弹窗；电脑上的名单加详情在 admin.test.tsx
    stubViewport(true)
    const { handler } = backend()
    renderAt('/admin?tab=storage', handler)
    expect(await screen.findByText('个人网盘', { selector: '.admin-storage-label' })).toBeInTheDocument()
    expect(screen.getByText('2 人 · 1 人快满了')).toBeInTheDocument()
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(4)
    expect(within(table).getByText('单独设过')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '快满了' }))
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2)
    expect(screen.getByRole('table')).toHaveTextContent('林晓')

    fireEvent.click(screen.getByRole('button', { name: '调整' }))
    const dialog = await dialogTitled('调整 林晓 的空间')
    expect(within(dialog).getByText('网盘空间')).toBeInTheDocument()
  })
})
