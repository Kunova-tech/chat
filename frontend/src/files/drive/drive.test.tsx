import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityItem } from '../../api/activity'
import type { DriveFolder, DriveItem, ShareTarget, TrashItem } from '../../api/drive'
import type { Me } from '../../api/types'
import { activityAction, activityDetail, activityPath } from '../../activity/activityText'
import i18n from '../../i18n'
import { stubViewport } from '../../test/media'
import { renderAt } from '../../test/render'
import { shareSummary } from './shareText'
import { resetUploads } from './uploads'

// 个人网盘：我的文件（共享列、进文件夹、面包屑）、新建文件夹、分享弹窗、回收站（快到期、恢复、清空）、上传面板、手机、动态里的一条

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
  size: 4_100_000,
  image: false,
  thumbnail: false,
  childCount: 0,
  ownerId: 'u1',
  createdAt: now,
  updatedAt: now,
  shares: [],
  ...patch,
})

const lin: ShareTarget = { type: 'user', id: 'u2', name: '林晓', role: 'editor' }
const site = item({ id: 'd1', name: '官网改版', folder: true, mimeType: null, size: 0, childCount: 2, shares: [{ type: 'team', id: 't1', name: '官网改版小组', role: 'viewer' }] })
const plan = item({ id: 'f1', name: '年度计划汇报.pptx', mimeType: 'application/vnd.ms-powerpoint', shares: [lin] })
const memo = item({ id: 'f2', name: '周报.docx', mimeType: 'application/msword' })
const inside = item({ id: 'f3', name: '首页改版-第三稿.pdf', parentId: 'd1' })

const root: DriveFolder = { id: null, name: null, ownerId: 'u1', role: 'owner', path: [], shares: [], sharedAbove: false, items: [site, plan, memo] }
const folder: DriveFolder = {
  id: 'd1',
  name: '官网改版',
  ownerId: 'u1',
  role: 'owner',
  path: [{ id: 'd1', name: '官网改版' }],
  shares: site.shares,
  sharedAbove: false,
  items: [inside],
}

const day = 86_400_000
const trash: TrashItem[] = [
  { item: item({ id: 'x1', name: '旧版截图.png', mimeType: 'image/png' }), location: '官网改版', bytes: 1000, descendants: 0, deletedAt: now, expiresAt: new Date(Date.now() + 29 * day).toISOString() },
  { item: item({ id: 'x2', name: '预算草稿-旧.xlsx', mimeType: 'application/vnd.ms-excel' }), location: null, bytes: 2000, descendants: 0, deletedAt: now, expiresAt: new Date(Date.now() + 1.5 * day).toISOString() },
]

/** jsdom 里 <dialog> 算隐藏的：按标题找到弹窗，里面的东西用 hidden: true 找 */
const dialogTitled = async (title: string) => (await screen.findByText(title, { selector: 'h2' })).closest('dialog') as HTMLElement
const h = { hidden: true }

function backend() {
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
    if (u.pathname === '/api/drive/usage') return { status: 200, body: { used: 3_435_973_837, trash: 629_145_600, quota: 5_368_709_120 } }
    if (u.pathname === '/api/drive/items' && method === 'GET') {
      return { status: 200, body: u.searchParams.get('folder') === 'd1' ? folder : root }
    }
    if (u.pathname === '/api/drive/folders') return { status: 201, body: item({ id: 'n1', name: '合同', folder: true }) }
    if (u.pathname === '/api/drive/items/f1/shares' && method === 'GET') return { status: 200, body: [lin] }
    if (u.pathname === '/api/drive/items/f1/shares') return { status: 200, body: [lin] }
    if (u.pathname === '/api/drive/share-targets') {
      const q = u.searchParams.get('query') ?? ''
      return {
        status: 200,
        body: {
          people: q.includes('周') ? [{ type: 'user', id: 'u3', name: '周航', avatarUrl: null }] : [],
          departments: q.includes('财') ? [{ type: 'department', id: 'p1', name: '财务部' }] : [],
          teams: [],
        },
      }
    }
    if (u.pathname === '/api/drive/trash' && method === 'GET') return { status: 200, body: trash }
    if (u.pathname === '/api/drive/trash' && method === 'DELETE') return { status: 200, body: { deleted: 2 } }
    if (/^\/api\/drive\/trash\/[^/]+\/restore$/.test(u.pathname)) return { status: 200, body: trash[0].item }
    if (u.pathname === '/api/drive/shared') return { status: 200, body: [] }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { state, handler }
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  stubViewport(false)
  resetUploads()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('drive', () => {
  it('listsMyFilesWithWhoTheyAreSharedWithAndOpensFolders', async () => {
    const { handler } = backend()
    const { router } = renderAt('/files/drive', handler)

    const nav = await screen.findByRole('navigation', { name: '文件分类' })
    expect(within(nav).getByRole('link', { name: '我的文件' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: '共享给我' })).toHaveAttribute('href', '/files/shared')
    expect(within(nav).getByRole('link', { name: '回收站' })).toHaveAttribute('href', '/files/trash')
    // 左下角的空间：已用 / 共
    expect(await screen.findByRole('img', { name: /回收站 600 MB，共 5 GB/ })).toBeInTheDocument()

    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows[1]).toHaveTextContent('官网改版')
    expect(rows[1]).toHaveTextContent('官网改版小组 可以查看')
    expect(rows[2]).toHaveTextContent('林晓 可以编辑')
    expect(rows[3]).toHaveTextContent('只有你')
    expect(screen.getByText(/1 个文件夹 · 2 个文件/)).toBeInTheDocument()

    fireEvent.click(within(rows[1]).getByRole('link', { name: '打开 官网改版' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/files/drive/d1'))
    const heading = await screen.findByRole('heading', { level: 1 })
    await waitFor(() => expect(heading).toHaveTextContent('我的文件官网改版'))
    expect(within(heading).getByRole('link', { name: '我的文件' })).toHaveAttribute('href', '/files/drive')
    expect(await screen.findByText(/这个文件夹分享给了 官网改版小组 可以查看/)).toBeInTheDocument()
    expect(await screen.findByText('首页改版-第三稿.pdf')).toBeInTheDocument()
  })

  it('createsAFolderFromTheNewMenu', async () => {
    const { handler, state } = backend()
    renderAt('/files/drive/d1', handler)
    await screen.findByText('首页改版-第三稿.pdf')

    fireEvent.click(screen.getByRole('button', { name: '新建或上传' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '新建文件夹' }))
    const dialog = await dialogTitled('新建文件夹')
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: '  合同 ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '新建', ...h }))
    // 放在正在看的文件夹里
    await waitFor(() => expect(state.calls).toContain('POST /api/drive/folders'))
    expect(state.bodies[state.calls.indexOf('POST /api/drive/folders')]).toEqual({ parentId: 'd1', name: '合同' })
  })

  it('sharesWithAColleagueAndNotifiesThem', async () => {
    const { handler, state } = backend()
    renderAt('/files/drive', handler)
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '分享 年度计划汇报.pptx' }))

    const dialog = await dialogTitled('分享「年度计划汇报.pptx」')
    await within(dialog).findByText('林晓')
    fireEvent.change(within(dialog).getByLabelText('添加同事、部门或团队'), { target: { value: '周' } })
    fireEvent.click(await within(dialog).findByRole('button', { name: /周航/, ...h }))
    expect(within(dialog).getByRole('checkbox', { name: /通知他们/, ...h })).toBeChecked()
    fireEvent.click(within(dialog).getByRole('button', { name: '完成', ...h }))

    await waitFor(() => expect(state.calls).toContain('PUT /api/drive/items/f1/shares'))
    expect(state.bodies[state.calls.indexOf('PUT /api/drive/items/f1/shares')]).toEqual({
      entries: [
        { type: 'user', id: 'u2', role: 'editor' },
        { type: 'user', id: 'u3', role: 'viewer' },
      ],
      notifyPeople: true,
    })
  })

  it('trashMarksItemsAboutToGoAndRestoresAndEmpties', async () => {
    const { handler, state } = backend()
    renderAt('/files/trash', handler)
    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows[1]).toHaveTextContent('我的文件 › 官网改版')
    expect(rows[1]).toHaveTextContent('29 天')
    expect(within(rows[2]).getByText('2 天后永久删除')).toHaveClass('drive-expiring')
    expect(screen.getByText('已用 3.2 GB')).toBeInTheDocument()

    fireEvent.click(within(rows[1]).getByRole('button', { name: '恢复' }))
    await waitFor(() => expect(state.calls).toContain('POST /api/drive/trash/x1/restore'))

    fireEvent.click(screen.getByRole('button', { name: '清空回收站' }))
    const confirm = await dialogTitled('清空回收站？')
    expect(confirm).toHaveTextContent('2 项会永久删除')
    fireEvent.click(within(confirm).getByRole('button', { name: '清空回收站', ...h }))
    await waitFor(() => expect(state.calls).toContain('DELETE /api/drive/trash'))
  })

  it('uploadsPickedFilesAndShowsProgress', async () => {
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
        this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 })
        setTimeout(() => {
          this.status = 201
          this.responseText = JSON.stringify(item({ id: 'u9', name: 'a.pdf' }))
          this.onload?.()
        }, 0)
      }
      abort() {}
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const { handler } = backend()
    renderAt('/files/drive/d1', handler)
    await screen.findByText('首页改版-第三稿.pdf')

    const input = screen.getByTestId('drive-file-input')
    fireEvent.change(input, { target: { files: [new File(['xx'], 'a.pdf', { type: 'application/pdf' })] } })
    const panel = await screen.findByRole('region', { name: '上传' })
    await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('传好了 1 个'))
    expect(sent).toEqual(['/api/drive/files?parentId=d1'])
  })

  it('onAPhoneHasChipsAndAPlusButton', async () => {
    stubViewport(true)
    const { handler } = backend()
    renderAt('/files/drive', handler)
    const chips = await screen.findByRole('navigation', { name: '文件分类' })
    expect(within(chips).getByRole('link', { name: '我的文件' })).toHaveAttribute('aria-current', 'page')
    expect(within(chips).getByRole('link', { name: '回收站' })).toBeInTheDocument()
    expect(await screen.findByText('年度计划汇报.pptx')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建或上传' })).toHaveClass('drive-fab')

    fireEvent.click(screen.getByRole('button', { name: '年度计划汇报.pptx 的更多操作' }))
    const sheet = await screen.findByRole('dialog', { name: '年度计划汇报.pptx 的更多操作' })
    expect(within(sheet).getByRole('button', { name: '分享' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: '删除' })).toBeInTheDocument()
  })
})

describe('drive text', () => {
  it('summarisesWhoCanSeeAnItem', () => {
    const t = i18n.t.bind(i18n)
    expect(shareSummary([], t)).toBe('只有你')
    expect(shareSummary([lin], t)).toBe('林晓 可以编辑')
    expect(shareSummary([{ ...lin, role: 'viewer' }, { type: 'department', id: 'p', name: '财务部', role: 'viewer' }], t)).toBe('林晓、财务部 可以查看')
    expect(shareSummary([lin, { ...lin, id: 'a' }, { ...lin, id: 'b' }], t)).toBe('林晓、林晓 等 3 个')
  })

  it('activityForASharedFolderOpensIt', () => {
    const t = i18n.t.bind(i18n)
    const shared: ActivityItem = {
      id: 'a1',
      kind: 'file_shared',
      createdAt: now,
      read: false,
      actor: { id: 'u2', displayName: '林晓', avatarUrl: null },
      conversation: null,
      message: null,
      emoji: null,
      event: null,
      team: null,
      file: { id: 'd9', name: '设计稿', folder: true },
    }
    expect(activityAction(shared, null, t)).toBe('分享了一个文件夹给你')
    expect(activityDetail(shared, () => '', t)).toBe('设计稿')
    expect(activityPath(shared, false)).toBe('/files/drive/d9')
    expect(activityPath({ ...shared, file: { id: 'f9', name: 'a.pdf', folder: false } }, false)).toBe('/files/shared')
  })
})
