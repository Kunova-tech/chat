import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import type { DepartmentRow, Employee } from '../api/admin'
import type { AiosEntity, AiosState } from '../api/aios'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'boss@kunzz.example',
  displayName: 'Boss',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  role: 'superadmin',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

const employee = (patch: Partial<Employee> = {}): Employee => ({
  id: 'u2',
  displayName: 'Chen Chen',
  email: 'chen@example.com',
  status: 'active',
  superadmin: false,
  passwordSet: true,
  lastSignInAt: '2026-12-03T08:00:00Z',
  createdAt: '2026-11-01T08:00:00Z',
  avatarUrl: null,
  ...patch,
})

interface Backend {
  me?: Me
  employees?: Employee[]
  departments?: DepartmentRow[]
  aios?: AiosState
  stickerEditors?: string[]
}

const GB = 1024 ** 3
/** 空间页的假数据：一个快满了的人，一个团队 */
const storageUsage = {
  personal: 9 * GB, people: 1, peopleNearlyFull: 1, channel: GB, teams: 1, teamsNearlyFull: 0, trashAndVersions: 0, nearlyFull: 0.9,
  rows: [
    { type: 'user', id: 'u5', name: 'Full Person', detail: 'full@example.com', channels: 0, used: 9.5 * GB, quota: 10 * GB, custom: false },
    { type: 'team', id: 't1', name: 'Sales Team', detail: null, channels: 3, used: GB, quota: 20 * GB, custom: true },
  ],
}

let deptSeq = 0
/** 一个部门（中文名、英文名，没有的写 null） */
const dept = (nameZh: string | null, nameEn: string | null = null, memberCount = 0): DepartmentRow => ({
  id: `d${++deptSeq}`,
  nameZh,
  nameEn,
  memberCount,
  icon: null,
})

/** 假后端 */
function backend(opts: Backend = {}) {
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') return { status: 200, body: opts.me ?? me() }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/admin/employees') return { status: 200, body: opts.employees ?? [] }
    if (url === '/api/admin/departments' && method === 'GET') return { status: 200, body: opts.departments ?? [] }
    if (url === '/api/admin/aios' && method === 'GET') return { status: 200, body: opts.aios ?? { page: null, link: null } }
    if (url === '/api/admin/department-channels') return { status: 200, body: { links: [], options: [] } }
    if (url === '/api/stickers/editors') return { status: 200, body: { userIds: opts.stickerEditors ?? [] } }
    if (url.startsWith('/api/stickers/editors/') && method !== 'GET') return { status: 204 }
    if (url === '/api/admin/drive-usage') return { status: 200, body: storageUsage }
    if (url.startsWith('/api/admin/drive-quotas/') && method === 'GET') return { status: 200, body: { used: 9 * GB, trash: 0, quota: 10 * GB } }
    if (url.startsWith('/api/admin/drive-team-quotas/') && method === 'GET') return { status: 200, body: { used: GB, trash: 0, quota: 20 * GB } }
    if (url.match(/^\/api\/admin\/employees\/[^/]+\/(disable|enable)$/) && method === 'POST') return { status: 204 }
    return { status: 404, body: { code: 'unknown' } }
  }
}

/** 打开某人的管理面板：电脑上点名单里的他（面板在右边），手机上点表格那一行的「管理」（弹出来） */
async function openPanel(name: string) {
  const cell = await screen.findByText(name, { selector: '.admin-name-text' })
  const row = cell.closest('tr')
  if (row) {
    fireEvent.click(within(row).getByRole('button', { name: '管理' }))
    await waitFor(() => expect(document.querySelector('dialog.employee-panel')).not.toBeNull())
    return document.querySelector('dialog.employee-panel') as HTMLElement
  }
  fireEvent.click(cell.closest('button')!)
  await waitFor(() => expect(document.querySelector('.employee-panel.is-inline h2')).toHaveTextContent(name))
  return document.querySelector('.employee-panel.is-inline') as HTMLElement
}

/** 员工资料里：点「选部门」或「加部门」，选一个（一个人可以在几个部门） */
async function addDepartment(root: HTMLElement, name: string, button = '加部门') {
  fireEvent.click(within(root).getByRole('button', { name: button, hidden: true }))
  fireEvent.click(await within(root).findByRole('option', { name, hidden: true }))
}

/** 点开部门下拉，选一项（只能选、不能打字） */
async function pickDepartment(root: HTMLElement, name: string, label = '部门') {
  fireEvent.click(within(root).getByRole('combobox', { name: label, hidden: true }))
  fireEvent.click(await within(root).findByRole('option', { name, hidden: true }))
}

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)
const posts = (fetchMock: ReturnType<typeof renderAt>['fetchMock']) =>
  fetchMock.mock.calls.filter(([url, init]) => url === '/api/admin/employees' && (init as RequestInit | undefined)?.method === 'POST')
const callsTo = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], suffix: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith(suffix) && (init as RequestInit | undefined)?.method)

describe('admin console', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    // jsdom 没有 matchMedia：「聊天」首页要分手机和电脑
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('employees show sign-in state', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    renderAt(
      '/admin?tab=employees',
      backend({
        employees: [
          employee({ id: 'u2', displayName: 'Never In', lastSignInAt: null }),
          employee({ id: 'u3', displayName: 'No Pass', passwordSet: false, lastSignInAt: null }),
          employee({ id: 'u4', displayName: 'Regular' }),
        ],
      }),
    )

    expect(await screen.findByText('还没登录过')).toBeInTheDocument()
    expect(screen.getByText('还没改临时密码')).toBeInTheDocument()
    // 「上次登录」那一列只写时间
    expect(document.querySelectorAll('.employee-seen')[2]).toHaveTextContent(/\d{1,2}:\d{2}/)
  })

  it('disable asks first, enable is instant, and the own switch is locked', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    const base = backend({
      employees: [
        employee({ id: 'u1', displayName: 'Boss', superadmin: true }),
        employee({ id: 'u2', displayName: 'Chen Chen' }),
        employee({ id: 'u3', displayName: 'Gone', status: 'disabled' }),
      ],
    })
    const { fetchMock } = renderAt('/admin?tab=employees', base)

    await screen.findByText('Chen Chen')
    const switches = screen.getAllByRole('switch', { name: '启用' })
    expect(switches.map((s) => (s as HTMLInputElement).checked)).toEqual([true, true, false])
    expect(switches[0]).toBeDisabled()

    fireEvent.click(switches[1])
    expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(0)
    const dialog = (await screen.findByText('停用 Chen Chen？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(1))

    fireEvent.click(switches[2])
    await waitFor(() => expect(callsTo(fetchMock, '/u3/enable')).toHaveLength(1))
  })

  it('filters and searches the list', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    renderAt(
      '/admin?tab=employees',
      backend({
        employees: [
          employee({ id: 'u2', displayName: 'Chen Chen' }),
          employee({ id: 'u3', displayName: 'Gone', email: 'gone@example.com', status: 'disabled' }),
        ],
      }),
    )

    await screen.findByText('Chen Chen')
    // 「状态：全部」下拉选「已停用」
    fireEvent.click(screen.getByRole('button', { name: /^状态/ }))
    fireEvent.click(screen.getByRole('option', { name: /已停用/ }))
    expect(screen.queryByText('Chen Chen')).not.toBeInTheDocument()
    expect(screen.getByText('Gone')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^状态/ }))
    fireEvent.click(screen.getAllByRole('option')[0])
    fireEvent.change(screen.getByRole('searchbox', { name: '按名字或邮箱找' }), { target: { value: 'GONE@' } })
    expect(screen.queryByText('Chen Chen')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox', { name: '按名字或邮箱找' }), { target: { value: 'nobody' } })
    expect(screen.getByText('没有找到')).toBeInTheDocument()
  })

  it('every edit is in the manage panel', async () => {
    // 手机上列表只有开关和「管理」
    stubViewport(true)
    renderAt('/admin?tab=employees', backend({ employees: [employee()] }))

    await screen.findByText('Chen Chen', { selector: '.admin-name-text' })
    // 列表上只有开关和「管理」
    expect(screen.queryByRole('button', { name: '改名' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '改邮箱' })).not.toBeInTheDocument()
    const panel = await openPanel('Chen Chen')
    for (const name of ['改邮箱', '发重设密码链接', '删除照片', '删除 Chen Chen…']) {
      expect(within(panel).getByRole('button', { name, hidden: true })).toBeInTheDocument()
    }
    expect(within(panel).getByRole('switch', { name: /^管理员/, hidden: true })).not.toBeChecked()
    expect(within(panel).getByRole('button', { name: '删除照片', hidden: true })).toBeDisabled()
  })

  it('admin removes a photo', async () => {
    const base = backend({ employees: [employee({ avatarUrl: '/api/users/u2/avatar/0123456789' })] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url.endsWith('/u2/avatar') && init?.method === 'DELETE') return { status: 204 }
      return base(url, init)
    })

    const panel = await openPanel('Chen Chen')
    fireEvent.click(within(panel).getByRole('button', { name: '删除照片', hidden: true }))
    expect(callsTo(fetchMock, '/u2/avatar')).toHaveLength(0)

    const dialog = (await screen.findByText('删除 Chen Chen 的头像照片？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/avatar')).toHaveLength(1))
    expect((callsTo(fetchMock, '/u2/avatar')[0][1] as RequestInit).method).toBe('DELETE')
    expect(callsTo(fetchMock, '/u2/avatar')[0][0]).toBe('/api/admin/employees/u2/avatar')
  })

  it('delete asks for the email first', async () => {
    let list = [employee()]
    const base = backend()
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees') return { status: 200, body: list }
      if (url === '/api/admin/employees/u2' && init?.method === 'DELETE') {
        list = []
        return { status: 204 }
      }
      return base(url, init)
    })

    const panel = await openPanel('Chen Chen')
    fireEvent.click(within(panel).getByRole('button', { name: '删除 Chen Chen…', hidden: true }))
    const dialog = (await screen.findByText('删除 Chen Chen？')).closest('dialog')!
    const go = within(dialog).getByRole('button', { name: '删除员工', hidden: true })
    expect(go).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText(/输入他的邮箱/), { target: { value: 'chen@' } })
    expect(go).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText(/输入他的邮箱/), { target: { value: ' Chen@Example.com ' } })
    fireEvent.click(go)

    await waitFor(() => expect(callsTo(fetchMock, '/employees/u2')).toHaveLength(1))
    expect(await screen.findByText('已删除 Chen Chen')).toBeInTheDocument()
    expect(document.querySelector('dialog.employee-panel')).toBeNull()
  })

  it('own panel has no delete and the role choice is locked', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee({ id: 'u1', displayName: 'Boss', superadmin: true })] }))

    const panel = await openPanel('Boss')
    expect(within(panel).queryByRole('button', { name: /^删除 Boss/, hidden: true })).not.toBeInTheDocument()
    expect(within(panel).getByRole('radio', { name: '管理员', hidden: true })).toBeDisabled()
    expect(within(panel).getByRole('radio', { name: '成员', hidden: true })).toBeDisabled()
    expect(within(panel).getByText('锁定')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: '重设密码', hidden: true })).toBeInTheDocument()
    // 不能给自己发消息
    expect(within(panel).getByRole('button', { name: '发消息', hidden: true })).toBeDisabled()
  })

  it('the waiting link clears an earlier search, and a person link switches the open panel', async () => {
    const { router } = renderAt(
      '/admin',
      backend({
        employees: [
          employee({ id: 'u2', displayName: 'Chen Chen' }),
          employee({ id: 'u3', displayName: 'New Kid', passwordSet: false, lastSignInAt: null }),
        ],
      }),
    )
    const list = await screen.findByRole('region', { name: '员工名单' })
    await within(list).findByText('New Kid')
    const search = screen.getByRole('searchbox', { name: '按名字或邮箱找' })
    const link = document.querySelector('.admin-nav-waiting')!
    fireEvent.change(search, { target: { value: 'chen' } })
    fireEvent.click(link)
    expect(await within(list).findByText('New Kid')).toBeInTheDocument()
    expect(search).toHaveValue('')
    // 地址没变也算：自己换了筛选再点一次
    fireEvent.click(screen.getByRole('button', { name: /全部\s*2/ }))
    fireEvent.click(link)
    await waitFor(() => expect(within(list).queryByText('Chen Chen')).toBeNull())

    await act(() => router.navigate('/admin?person=u2'))
    await waitFor(() => expect(document.querySelector('.employee-panel.is-inline h2')).toHaveTextContent('Chen Chen'))
    await act(() => router.navigate('/admin?person=u3'))
    await waitFor(() => expect(document.querySelector('.employee-panel.is-inline h2')).toHaveTextContent('New Kid'))
  })

  it('the open panel follows a change by another admin and never puts the old value back', async () => {
    let now = employee({ phone: '111' })
    const base = backend()
    const { fetchMock, client } = renderAt('/admin', (url, init) => {
      if (url === '/api/admin/employees') return { status: 200, body: [now] }
      if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
        now = { ...now, phone: JSON.parse(init.body as string).phone }
        return { status: 200, body: now }
      }
      return base(url, init)
    })
    const panel = await openPanel('Chen Chen')
    const save = within(panel).getByRole('button', { name: '保存' })
    fireEvent.change(within(panel).getByLabelText('电话'), { target: { value: '222' } })

    // 别的管理员改了名字和电话
    now = { ...now, displayName: 'Chen New', phone: '333' }
    await act(() => client.invalidateQueries({ queryKey: ['admin'] }))
    await waitFor(() => expect(within(panel).getByLabelText('显示名称')).toHaveValue('Chen New'))
    expect(within(panel).getByLabelText('电话')).toHaveValue('222')
    expect(within(panel).getByText('刚被别人改过：电话「333」。保存会换成你写的。')).toBeInTheDocument()

    fireEvent.click(save)
    await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
    expect(callsTo(fetchMock, '/employees/u2')).toHaveLength(0)
    expect(await within(panel).findByText('已保存')).toBeInTheDocument()
    expect(within(panel).queryByText(/刚被别人改过/)).toBeNull()
    expect(save).toBeDisabled()
  })

  it('edit profile: name, department and phone save together (no job title)', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    const finance = dept('财务部', 'Finance', 1)
    const accounting = dept('会计部', null)
    let saved = employee({ department: finance, phone: null })
    const base = backend({ employees: [saved], departments: [finance, accounting] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees') return { status: 200, body: [saved] }
      if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
        const body = JSON.parse(init.body as string)
        const departments = [finance, accounting].filter((d) => body.departmentIds.includes(d.id))
        saved = { ...saved, phone: body.phone, department: departments[0], departments }
        return { status: 200, body: saved }
      }
      if (url.endsWith('/employees/u2') && init?.method === 'PATCH') {
        saved = { ...saved, ...JSON.parse(init.body as string) }
        return { status: 200, body: saved }
      }
      return base(url, init)
    })

    expect(await screen.findByText('财务部', { selector: '.member-dept-tag' })).toBeInTheDocument()
    const panel = await openPanel('Chen Chen')
    const save = within(panel).getByRole('button', { name: '保存', hidden: true })
    expect(save).toBeDisabled()
    const field = within(panel).getByRole('group', { name: '部门', hidden: true })
    expect(within(field).getByText('财务部')).toBeInTheDocument()
    // 只有一个部门：不用写哪个是主部门
    expect(within(field).queryByText('主部门')).toBeNull()
    expect(within(panel).queryByLabelText('职位')).not.toBeInTheDocument()
    fireEvent.click(within(field).getByRole('button', { name: '去掉 财务部', hidden: true }))
    await addDepartment(field, '会计部', '选部门')
    fireEvent.change(within(panel).getByLabelText('电话'), { target: { value: 'abc' } })
    expect(within(panel).getByText('电话只能有数字、空格和 + - ( )')).toBeInTheDocument()
    expect(save).toBeDisabled()
    fireEvent.change(within(panel).getByLabelText('电话'), { target: { value: '012-345 6789' } })
    fireEvent.click(save)

    await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/profile')[0])).toEqual({ departmentIds: [accounting.id], phone: '012-345 6789' })
    // 名字没改：不调改名
    expect(callsTo(fetchMock, '/employees/u2')).toHaveLength(0)
    expect(await screen.findByText('会计部', { selector: '.member-dept-tag' })).toBeInTheDocument()

    fireEvent.change(within(panel).getByLabelText('显示名称'), { target: { value: 'Chen Fixed' } })
    fireEvent.click(save)
    await waitFor(() => expect(callsTo(fetchMock, '/employees/u2')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/employees/u2')[0])).toEqual({ displayName: 'Chen Fixed' })
    expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1)
  })

  // 管理后台和线上一样是单独的页：设置左栏里没有它，打开管理后台也不带设置左栏
  it('desktop: tabs on the left, the list and the picked person side by side', async () => {
    const { fetchMock } = renderAt(
      '/admin',
      backend({
        employees: [
          employee({ id: 'u1', displayName: 'Boss', superadmin: true }),
          employee({ id: 'u2', displayName: 'Chen Chen' }),
          employee({ id: 'u3', displayName: 'New Kid', passwordSet: false, lastSignInAt: null }),
          employee({ id: 'u4', displayName: 'Gone', status: 'disabled' }),
        ],
      }),
    )

    // 左栏：分页带人数，下面提醒还有人没设密码
    const nav = await screen.findByRole('navigation', { name: '管理后台的分页' })
    const tab = await within(nav).findByRole('tab', { name: '员工' })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(tab).toHaveTextContent('员工4'))
    expect(within(nav).getByRole('link', { name: /1 人还没设密码/ })).toHaveAttribute('href', '/admin?state=waiting')
    // 没有大标题、数字卡片和表格
    expect(document.querySelector('.admin-stats')).toBeNull()
    expect(document.querySelector('table')).toBeNull()

    // 名单：没点过时右边是第一个人；只有不正常的人带小标签
    const list = screen.getByRole('region', { name: '员工名单' })
    const items = within(list).getAllByRole('button', { name: /Boss|Chen Chen|New Kid|Gone/ })
    expect(items).toHaveLength(4)
    expect(items[0]).toHaveAttribute('aria-current', 'true')
    expect(document.querySelector('.employee-panel.is-inline h2')).toHaveTextContent('Boss')
    expect(within(items[2]).getByText('待设密码')).toBeInTheDocument()
    expect(within(items[1]).queryByText('已启用')).toBeNull()

    // 点一个人：右边换成他，停用开关在面板里，先问
    const panel = await openPanel('Chen Chen')
    fireEvent.click(within(panel).getByRole('switch', { name: '启用' }))
    expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(0)
    const dialog = (await screen.findByText('停用 Chen Chen？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(1))
  })

  it('desktop: chips filter the list, and the waiting link opens only those people', async () => {
    renderAt(
      '/admin?state=waiting',
      backend({
        employees: [
          employee({ id: 'u1', displayName: 'Boss', superadmin: true }),
          employee({ id: 'u2', displayName: 'Chen Chen' }),
          employee({ id: 'u3', displayName: 'New Kid', passwordSet: false, lastSignInAt: null }),
        ],
      }),
    )

    const list = await screen.findByRole('region', { name: '员工名单' })
    await within(list).findByText('New Kid')
    expect(within(list).queryByText('Chen Chen')).toBeNull()
    expect(screen.getByRole('button', { name: /待设密码\s*1/ })).toHaveAttribute('aria-pressed', 'true')
    // 没有停用的人：「已停用」不出现
    expect(screen.queryByRole('button', { name: /已停用/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /管理员\s*1/ }))
    expect(within(list).getByText('Boss')).toBeInTheDocument()
    expect(within(list).queryByText('New Kid')).toBeNull()
    expect(document.querySelector('.employee-panel.is-inline h2')).toHaveTextContent('Boss')

    fireEvent.click(screen.getByRole('button', { name: /全部\s*3/ }))
    fireEvent.change(screen.getByRole('searchbox', { name: '按名字或邮箱找' }), { target: { value: 'kid' } })
    expect(within(list).getAllByRole('button', { name: /New Kid/ })).toHaveLength(1)
    expect(within(list).queryByText('Boss')).toBeNull()
  })

  it('admin is its own page, not inside settings', async () => {
    renderAt('/settings/profile', backend())
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeInTheDocument()
    const tiles = [...document.querySelectorAll('.settings-tile > h2')].map((h) => h.textContent)
    expect(tiles).toEqual(['个人资料', '通知', '外观', '关于'])
  })

  it('admin page has no settings column', async () => {
    renderAt('/admin', backend({ employees: [employee()] }))
    expect(await screen.findByRole('button', { name: '添加员工' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '设置分类' })).not.toBeInTheDocument()
  })

  it('opens on employees, also for an unknown tab, and has no applications tab', async () => {
    renderAt('/admin?tab=nope', backend({ employees: [employee()] }))
    expect(await screen.findByRole('button', { name: '添加员工' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '员工' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: '员工' })).toHaveAttribute('href', '/admin')
    expect(screen.queryByRole('tab', { name: '申请' })).not.toBeInTheDocument()
  })

  it('recent activity lists admin actions with team names, newest first, under the last sign-in', async () => {
    const base = backend({ employees: [employee({ lastSignInAt: '2026-12-21T02:32:00Z' })] })
    renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/teams') return { status: 200, body: [{ id: 't1', name: 'Tokyo Group', memberCount: 3, owner: null }] }
      if (url.endsWith('/u2/activity')) {
        return {
          status: 200,
          body: [
            { action: 'team_add_member', at: '2026-12-20T02:00:00Z', actorId: 'u9', actorName: 'Wang Fang', teamId: 't1' },
            { action: 'grant_superadmin', at: '2026-12-04T02:00:00Z', actorId: 'u1', actorName: 'Boss', teamId: null },
          ],
        }
      }
      return base(url, init)
    })

    const panel = await openPanel('Chen Chen')
    // 上次登录在最上面（12 月 21 日），下面是管理记录，新的在前
    const items = await waitFor(() => {
      const found = panel.querySelectorAll('.employee-timeline > li')
      expect(found).toHaveLength(3)
      return [...found].map((li) => li.textContent)
    })
    expect(items[0]).toContain('登录')
    expect(items[1]).toContain('加入团队 Tokyo Group')
    expect(items[1]).toContain('Wang Fang')
    expect(items[2]).toContain('成为管理员')
  })

  it('quick action Message opens a one-on-one chat with the employee', async () => {
    const base = backend({ employees: [employee()] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url.endsWith('/api/chats') && init?.method === 'POST') {
        return { status: 200, body: { id: 'c9', type: 'direct', teamId: null, name: null, members: [] } }
      }
      return base(url, init)
    })

    const panel = await openPanel('Chen Chen')
    fireEvent.click(within(panel).getByRole('button', { name: '发消息', hidden: true }))
    const posts = () => callsTo(fetchMock, '/api/chats').filter(([, init]) => (init as RequestInit).method === 'POST')
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(JSON.parse(String((posts()[0][1] as RequestInit).body))).toEqual({ userIds: ['u2'] })
  })

  it('make admin asks first', async () => {
    const base = backend({ employees: [employee()] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url.endsWith('/u2/superadmin') && init?.method === 'PUT') return { status: 204 }
      return base(url, init)
    })

    const panel = await openPanel('Chen Chen')
    fireEvent.click(within(panel).getByRole('radio', { name: '管理员', hidden: true }))
    expect(callsTo(fetchMock, '/u2/superadmin')).toHaveLength(0)

    const dialog = (await screen.findByText('把 Chen Chen 设为管理员？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认设为管理员', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/superadmin')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/superadmin')[0])).toEqual({ superadmin: true })
  })

  it('super admin can make a colleague a super admin, after asking', async () => {
    const base = backend({ me: me({ platformAdmin: true }), employees: [employee(), employee({ id: 'u1', displayName: 'Boss' })] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/platform/super-admins/u2' && init?.method === 'PUT') return { status: 204 }
      return base(url, init)
    })

    const panel = await openPanel('Chen Chen')
    fireEvent.click(within(panel).getByRole('switch', { name: /^超级管理员/, hidden: true }))
    expect(callsTo(fetchMock, '/super-admins/u2')).toHaveLength(0)

    const dialog = (await screen.findByText('把 Chen Chen 设为超级管理员？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认设为超级管理员', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/super-admins/u2')).toHaveLength(1))
  })

  it('super admin cannot remove their own super admin', async () => {
    renderAt(
      '/admin?tab=employees',
      backend({ me: me({ platformAdmin: true }), employees: [employee({ id: 'u1', displayName: 'Boss', platformAdmin: true })] }),
    )
    const own = await openPanel('Boss')
    expect(within(own).getByRole('switch', { name: /^超级管理员/, hidden: true })).toBeDisabled()
  })

  it('company admins do not see the super admin switch', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee()] }))
    const panel = await openPanel('Chen Chen')
    expect(within(panel).queryByRole('switch', { name: /^超级管理员/, hidden: true })).not.toBeInTheDocument()
  })

  it('add employee', async () => {
    const created = employee({ id: 'u9', displayName: 'New Hire', email: 'new@example.com', passwordSet: false })
    const base = backend({ employees: [employee()], departments: [dept('采购部', 'Purchasing')] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees' && init?.method === 'POST') {
        return { status: 201, body: { employee: created, mailSent: true } }
      }
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '添加员工' }))
    const dialog = (await screen.findByText('添加一位员工')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('显示名称'), { target: { value: 'New Hire' } })
    fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'new@example.com' } })
    expect(within(dialog).queryByLabelText('职位')).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('电话'), { target: { value: 'call me' } })
    expect(within(dialog).getByRole('button', { name: '添加', hidden: true })).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('电话'), { target: { value: ' 012-345 6789 ' } })
    await pickDepartment(dialog, '采购部')
    fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))

    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    expect(bodyOf(posts(fetchMock)[0])).toEqual({
      displayName: 'New Hire',
      email: 'new@example.com',
      phone: '012-345 6789',
      department: '采购部',
    })
    expect(await screen.findByText(/已添加 New Hire，临时密码发到 new@example\.com/)).toBeInTheDocument()
  })

  it('add employee has no language picker and lays out name, email, phone, department', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee()] }))

    fireEvent.click(await screen.findByRole('button', { name: '添加员工' }))
    const dialog = (await screen.findByText('添加一位员工')).closest('dialog')!
    expect(within(dialog).queryByLabelText('语言')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /语言|中文|English/, hidden: true })).not.toBeInTheDocument()
    const order = ['显示名称', '邮箱', '电话', '部门'].map((label) => within(dialog).getByLabelText(label))
    const inputs = [...dialog.querySelectorAll('.admin-form-two input, .admin-form-two [role=combobox]')]
    expect(inputs).toEqual(order)
  })

  describe('departments that follow AIOS', () => {
    const page = 'https://aios.example/system/core/organization'
    const linkedState = (patch: Partial<NonNullable<AiosState['link']>> = {}): AiosState => ({
      page,
      link: { entityName: 'Holdings', lastOkAt: new Date().toISOString(), problem: null, ...patch },
    })
    const holdings: AiosEntity = {
      name: 'Holdings',
      departments: [
        { id: 'a1', parent: null, company: null, name: 'IT Department' },
        { id: 'a2', parent: null, company: null, name: 'finance' },
        { id: 'a3', parent: 'IT Department', company: null, name: 'Support' },
      ],
    }

    it('corrects matches from a table that only has the company’s own AIOS departments', async () => {
      const tech = dept('技术部', 'Technology', 2)
      const finance = dept('财务部', 'Finance', 1)
      const design = dept('设计部', 'Design')
      const base = backend({ departments: [tech, finance, design], aios: linkedState() })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url === '/api/admin/aios/departments') return { status: 200, body: holdings }
        if (url === '/api/admin/aios' && init?.method === 'PUT') return { status: 200, body: linkedState() }
        return base(url, init)
      })
      fireEvent.click(await screen.findByRole('button', { name: '对照表' }))
      const form = await screen.findByRole('region', { name: '部门对照表' })
      // 名字一样的已经选好，拿不准的留着；AIOS 多出来的会加进来
      const pickFor = (name: string) => within(form).getByRole('button', { name: new RegExp(`^${name} 对应的 AIOS 部门`) })
      expect(await within(form).findByRole('button', { name: /^财务部 对应的 AIOS 部门/ })).toHaveTextContent('finance')
      // 没有地方换成别家
      expect(within(form).queryByText('Holdings')).toBeNull()
      expect(pickFor('技术部')).toHaveTextContent('AIOS 还没有，先留着')
      expect(within(form).getByText('1 个对上，2 个先留着，新加 2 个')).toBeInTheDocument()

      // 已经给别的部门的不能再选
      fireEvent.click(pickFor('技术部'))
      expect(await screen.findByRole('option', { name: /finance/, hidden: true })).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(screen.getByRole('option', { name: /^IT Department$/, hidden: true }))
      expect(within(form).getByText('2 个对上，1 个先留着，新加 1 个')).toBeInTheDocument()
      // 同名的改成「先留着」：说明白还是会自动对上，数字不变
      fireEvent.click(pickFor('财务部'))
      fireEvent.click(await screen.findByRole('option', { name: 'AIOS 还没有，先留着', hidden: true }))
      expect(within(form).getByText('同名，自动对上')).toBeInTheDocument()
      expect(within(form).getByText('2 个对上，1 个先留着，新加 1 个')).toBeInTheDocument()

      const puts = () => callsTo(fetchMock, '/api/admin/aios').filter(([, init]) => (init as RequestInit)?.method === 'PUT')
      expect(puts()).toHaveLength(0)
      fireEvent.click(within(form).getByRole('button', { name: '保存' }))
      await waitFor(() => expect(puts()).toHaveLength(1))
      expect(bodyOf(puts()[0])).toEqual({ matches: [{ departmentId: tech.id, aiosId: 'a1' }] })
      expect(await screen.findByRole('region', { name: '部门名单' })).toBeInTheDocument()
    })

    it('says why the list cannot be fetched', async () => {
      const base = backend({ departments: [dept('技术部')], aios: linkedState() })
      renderAt('/admin?tab=departments', (url, init) =>
        url === '/api/admin/aios/departments' ? { status: 503, body: { code: 'aios_key_rejected' } } : base(url, init),
      )
      fireEvent.click(await screen.findByRole('button', { name: '对照表' }))
      expect(await screen.findByText(/两台服务器上填的不一样/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    })

    it('keeps the AIOS name out of reach and the rest editable', async () => {
      const it_ = { ...dept('技术部', 'IT Department', 0), aiosId: 'a1' }
      const own = dept('设计部', 'Design')
      const base = backend({ departments: [it_, own], aios: linkedState() })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) =>
        url === `/api/admin/departments/${it_.id}` ? { status: 200, body: it_ } : base(url, init),
      )
      const list = await screen.findByRole('region', { name: '部门名单' })
      expect(await within(list).findByText(/跟着 AIOS · .+ 更新/)).toBeInTheDocument()
      // 两种都能建：正式的去 AIOS，「＋」建的只在 chat
      expect(within(list).getByRole('link', { name: '去 AIOS 新建部门' })).toHaveAttribute('href', page)
      expect(within(list).getAllByText('只在 chat')).toHaveLength(1)
      fireEvent.click(within(list).getByRole('button', { name: '新建部门' }))
      const creating = (await screen.findByRole('heading', { name: '新建部门', hidden: true })).closest('dialog')!
      expect(within(creating).getByText(/只在 chat 里用/)).toBeInTheDocument()
      fireEvent.click(within(creating).getByRole('button', { name: '取消', hidden: true }))

      fireEvent.click(within(list).getByText('技术部'))
      const detail = screen.getByRole('region', { name: '技术部' })
      expect(within(detail).getByRole('img', { name: /名字来自 AIOS/ })).toBeInTheDocument()
      expect(within(detail).getByText(/IT Department · 0 人/)).toBeInTheDocument()
      expect(within(detail).queryByRole('button', { name: '删除' })).toBeNull()
      expect(within(detail).getByRole('link', { name: '在 AIOS 修改' })).toHaveAttribute('target', '_blank')
      fireEvent.click(within(detail).getByRole('button', { name: '改中文名' }))
      const dialog = document.querySelector('dialog.department-dialog') as HTMLElement
      expect(within(dialog).queryByLabelText('英文名')).toBeNull()
      fireEvent.change(within(dialog).getByLabelText('中文名'), { target: { value: '科技部' } })
      fireEvent.click(within(dialog).getByText('保存'))
      const saved = () => callsTo(fetchMock, `/departments/${it_.id}`).filter(([, init]) => (init as RequestInit)?.method === 'PUT')
      await waitFor(() => expect(saved()).toHaveLength(1))
      expect(bodyOf(saved()[0])).toMatchObject({ nameZh: '科技部', nameEn: 'IT Department' })

      // 只在 chat 的照旧能改、能删
      fireEvent.click(within(list).getByText('设计部'))
      const mine = screen.getByRole('region', { name: '设计部' })
      expect(within(mine).getByRole('button', { name: '删除' })).toBeEnabled()
      expect(within(mine).getByRole('button', { name: '对到 AIOS' })).toBeInTheDocument()
    })

    it('moves everyone out of a department AIOS deleted', async () => {
      const old = { ...dept('财务部', 'Account', 2), aiosId: 'a9', aiosGone: true }
      const ops = { ...dept('营运部', 'Ops'), aiosId: 'a8' }
      const staff = ['u7', 'u8'].map((id) => employee({ id, displayName: `P ${id}`, email: `${id}@example.com`, department: old }))
      const base = backend({ departments: [old, ops], employees: staff, aios: linkedState({ problem: 'unreachable' }) })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url.endsWith('/members')) return { status: 200, body: ops }
        if (url === `/api/admin/departments/${old.id}` && init?.method === 'DELETE') return { status: 204 }
        return base(url, init)
      })
      expect(await screen.findByRole('img', { name: /在 AIOS 删掉了/ })).toBeInTheDocument()
      // 连不上时写明原因，还用着上一次的
      expect(await screen.findByText(/先用着 .+ 的名单/)).toHaveTextContent('连不上 AIOS')
      fireEvent.click(await screen.findByText('财务部', { selector: '.admin-name-text' }))
      const detail = screen.getByRole('region', { name: '财务部' })
      await within(detail).findByText(/里面还有 2 个人/)
      fireEvent.click(within(detail).getByRole('button', { name: /^全部移到/ }))
      fireEvent.click(await screen.findByRole('option', { name: '营运部', hidden: true }))
      fireEvent.click(within(detail).getByRole('button', { name: '移过去' }))
      await waitFor(() => expect(callsTo(fetchMock, `/departments/${ops.id}/members`)).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, `/departments/${ops.id}/members`)[0])).toEqual({ userIds: ['u7', 'u8'], from: old.id })
      await waitFor(() =>
        expect(callsTo(fetchMock, `/departments/${old.id}`).some(([, init]) => (init as RequestInit)?.method === 'DELETE')).toBe(true),
      )
    })

    it('lists the departments of each outlet of a group apart', async () => {
      const outlet = (name: string, id: string) => ({ ...dept(null, name), aiosId: id, aiosCompany: name.split(' · ')[0] })
      const rows = [
        outlet('Lakeside · Kitchen', 'a2'),
        { ...dept('财务部', 'Finance'), aiosId: 'a1' },
        outlet('Airport · Kitchen', 'a3'),
      ]
      renderAt('/admin?tab=departments', backend({ departments: rows, aios: linkedState() }))
      const list = await screen.findByRole('region', { name: '部门名单' })
      const head = await within(list).findByRole('region', { name: '总部' })
      expect(within(head).getAllByRole('listitem')).toHaveLength(1)
      expect(within(list).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['总部', 'Airport', 'Lakeside'])
      // 先选中显示出来的第一个（总部的），不是按字母的第一个
      expect(within(head).getByRole('button')).toHaveAttribute('aria-current', 'true')
      // 段名写了是哪一家，名字不再带一遍；右边的详情写全
      const kitchen = within(within(list).getByRole('region', { name: 'Lakeside' })).getByText('Kitchen')
      fireEvent.click(kitchen)
      expect(screen.getByRole('region', { name: 'Lakeside · Kitchen' })).toBeInTheDocument()
    })

    it('shows nothing about AIOS when the company is not connected', async () => {
      renderAt('/admin?tab=departments', backend({ departments: [dept('技术部')] }))
      expect(await screen.findByRole('button', { name: '新建部门' })).toBeInTheDocument()
      expect(screen.queryByText(/AIOS/)).toBeNull()
    })
  })

  describe('departments page', () => {
    it('lists both names and the head count, and only empty departments can be deleted', async () => {
      const used = dept('财务部', 'Finance', 3)
      const empty = dept(null, 'Logistics', 0)
      renderAt('/admin?tab=departments', backend({ departments: [used, empty] }))

      expect(await screen.findByRole('tab', { name: '部门', selected: true })).toBeInTheDocument()
      // 左边名单：显示的名字、另一种名字和人数；右边是选中的部门（没点过是第一个）
      const list = await screen.findByRole('region', { name: '部门名单' })
      const items = within(list).getAllByRole('listitem').map((li) => within(li).getByRole('button'))
      expect(items.map((b) => b.textContent)).toEqual(['财务部Finance3', 'Logistics0'])
      fireEvent.click(items[0])
      const detail = screen.getByRole('region', { name: '财务部' })
      // 标题下面一行写另一种语言的名字和人数
      expect(within(detail).getByText('Finance · 3 人')).toBeInTheDocument()
      expect(within(detail).getByRole('button', { name: '删除' })).toBeDisabled()
      fireEvent.click(items[1])
      const other = screen.getByRole('region', { name: 'Logistics' })
      expect(within(other).getByRole('button', { name: '删除' })).toBeEnabled()
      expect(within(other).getByText(/这个部门里还没有人/)).toBeInTheDocument()
    })

    it('shows who is in the department and links to them', async () => {
      const finance = dept('财务部', 'Finance', 1)
      renderAt(
        '/admin?tab=departments',
        backend({ departments: [finance], employees: [employee({ id: 'u7', displayName: 'Ann', department: finance }), employee()] }),
      )
      const detail = await screen.findByRole('region', { name: '财务部' })
      const ann = await within(detail).findByRole('link', { name: /Ann/ })
      expect(ann).toHaveAttribute('href', '/admin?person=u7')
      expect(within(detail).queryByText('Chen Chen')).toBeNull()
    })

    it('sorts by size with one button and has no reminder about people without a department', async () => {
      const small = dept('采购部', 'Purchasing', 1)
      const big = dept('技术部', 'Technology', 5)
      const loose = employee({ id: 'u9', displayName: 'Loose', department: null })
      renderAt(
        '/admin?tab=departments',
        backend({ departments: [small, big], employees: [employee({ id: 'u7', displayName: 'Ann', department: small }), loose] }),
      )
      const list = await screen.findByRole('region', { name: '部门名单' })
      const names = () => within(list).getAllByRole('listitem').map((li) => li.querySelector('.admin-name-text')?.textContent)
      await waitFor(() => expect(names()).toEqual(['采购部', '技术部']))
      // 一个排序按钮：写着现在的排法，点一下换成人数最多，再点换回来
      const sort = within(list).getByRole('button', { name: '排序: A–Z' })
      fireEvent.click(sort)
      expect(sort).toHaveAccessibleName('排序: 人数最多')
      expect(names()).toEqual(['技术部', '采购部'])
      fireEvent.click(sort)
      expect(names()).toEqual(['采购部', '技术部'])
      // 有人没有部门也不出提醒条；没有负责人
      expect(within(list).queryByRole('status')).toBeNull()
      expect(screen.queryByText(/负责人/)).toBeNull()
    })

    it('moves people to another department from the move button', async () => {
      const finance = dept('财务部', 'Finance', 2)
      const sales = dept('销售部', 'Sales', 0)
      const staff = [
        employee({ id: 'u7', displayName: 'Ann', department: finance }),
        employee({ id: 'u8', displayName: 'Bob', email: 'bob@example.com', department: finance }),
      ]
      const base = backend({ departments: [finance, sales], employees: staff })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url.endsWith('/members')) return { status: 200, body: finance }
        return base(url, init)
      })
      const detail = await screen.findByRole('region', { name: '财务部' })
      await within(detail).findByRole('link', { name: 'Bob' })
      // 菜单里只有别的部门，没有占位的那一项
      fireEvent.click(within(detail).getByRole('button', { name: '把 Ann 移到别的部门' }))
      const options = await screen.findAllByRole('option', { hidden: true })
      expect(options.map((o) => o.textContent)).toEqual(['销售部'])
      fireEvent.click(options[0])
      await waitFor(() => expect(callsTo(fetchMock, `/departments/${sales.id}/members`)).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, `/departments/${sales.id}/members`)[0])).toEqual({ userIds: ['u7'], from: finance.id })
    })

    it('shows people whose main department is another one, and takes them out without touching the others', async () => {
      const finance = dept('财务部', 'Finance', 1)
      const sales = dept('销售部', 'Sales', 1)
      const design = dept('设计部', 'Design', 0)
      const ann = employee({ id: 'u7', displayName: 'Ann', department: sales, departments: [sales, finance] })
      const base = backend({ departments: [finance, sales, design], employees: [ann] })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url.endsWith('/members/u7')) return { status: 204 }
        return base(url, init)
      })
      fireEvent.click(await screen.findByText('财务部', { selector: '.admin-name-text' }))
      const detail = await screen.findByRole('region', { name: '财务部' })
      await within(detail).findByRole('link', { name: 'Ann' })
      expect(within(detail).getByText(/主部门：销售部/)).toBeInTheDocument()
      // 已经在的部门不用再「移到」
      fireEvent.click(within(detail).getByRole('button', { name: '把 Ann 移到别的部门' }))
      expect((await screen.findAllByRole('option', { hidden: true })).map((o) => o.textContent)).toEqual(['设计部'])
      fireEvent.click(within(detail).getByRole('button', { name: '把 Ann 移出这个部门' }))
      await waitFor(() => expect(callsTo(fetchMock, `/departments/${finance.id}/members/u7`)).toHaveLength(1))
      expect((callsTo(fetchMock, `/departments/${finance.id}/members/u7`)[0][1] as RequestInit).method).toBe('DELETE')
    })

    it('adds people without taking them out of their departments', async () => {
      const finance = dept('财务部', 'Finance', 0)
      const sales = dept('销售部', 'Sales', 1)
      const design = dept('设计部', 'Design', 1)
      const ann = employee({ id: 'u7', displayName: 'Ann', department: sales, departments: [sales, design] })
      const base = backend({ departments: [finance, sales, design], employees: [ann] })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url.endsWith('/members')) return { status: 200, body: finance }
        return base(url, init)
      })
      fireEvent.click(await screen.findByText('财务部', { selector: '.admin-name-text' }))
      fireEvent.click(within(await screen.findByRole('region', { name: '财务部' })).getByRole('button', { name: '加人' }))
      const dialog = document.querySelector('dialog.dept-people-dialog') as HTMLElement
      expect(within(dialog).getByText(/原来的部门也还在/)).toBeInTheDocument()
      expect(within(dialog).getByText(/现在在 销售部、设计部/)).toBeInTheDocument()
      fireEvent.click(within(dialog).getByRole('checkbox', { name: /Ann/, hidden: true }))
      fireEvent.click(within(dialog).getByRole('button', { name: /加进来/, hidden: true }))
      await waitFor(() => expect(callsTo(fetchMock, `/departments/${finance.id}/members`)).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, `/departments/${finance.id}/members`)[0])).toEqual({ userIds: ['u7'] })
    })

    it('picks a channel for the department without adding anyone', async () => {
      const finance = dept('财务部', 'Finance', 2)
      const option = { channelId: 'c1', name: '财务群', teamId: 't1', teamName: '总部', isDefault: false, isPrivate: true }
      const linked = { departmentId: finance.id, channelId: 'c1', channelName: '财务群', teamId: 't1', teamName: '总部', isDefault: false, isPrivate: true, dailyReport: false, dailyReportAt: '17:30', notInChannel: 0 }
      let links: unknown[] = []
      const base = backend({ departments: [finance] })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url === '/api/admin/department-channels') return { status: 200, body: { links, options: [option] } }
        if (url === `/api/admin/departments/${finance.id}/channel`) {
          links = [linked]
          return { status: 200, body: { link: linked } }
        }
        return base(url, init)
      })
      const detail = await screen.findByRole('region', { name: '财务部' })
      expect(await within(detail).findByText('还没选频道')).toBeInTheDocument()
      expect(within(detail).getByText('部门的日报写在这里；不会把人加进频道')).toBeInTheDocument()
      fireEvent.click(within(detail).getByRole('button', { name: '财务部 的部门频道' }))
      fireEvent.click(await screen.findByRole('option', { name: /# 财务群/, hidden: true }))
      // 直接选上，不弹窗问加人
      await waitFor(() => expect(callsTo(fetchMock, `/departments/${finance.id}/channel`)).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, `/departments/${finance.id}/channel`)[0])).toEqual({ channelId: 'c1' })
      expect(await within(detail).findByText('# 财务群')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('turns the daily report on for a linked channel', async () => {
      const finance = dept('财务部', 'Finance', 2)
      const linked = { departmentId: finance.id, channelId: 'c1', channelName: '财务群', teamId: 't1', teamName: '总部', isDefault: false, isPrivate: true, dailyReport: false, dailyReportAt: '17:30', notInChannel: 2 }
      const option = { channelId: 'c1', name: '财务群', teamId: 't1', teamName: '总部', isDefault: false, isPrivate: true }
      let link = linked
      const base = backend({ departments: [finance] })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url === '/api/admin/department-channels') return { status: 200, body: { links: [link], options: [option] } }
        if (url === `/api/admin/departments/${finance.id}/daily-report`) {
          const sent = JSON.parse(String(init?.body)) as { on: boolean; at?: string }
          link = { ...link, dailyReport: sent.on, dailyReportAt: sent.at ?? link.dailyReportAt }
          return { status: 200, body: link }
        }
        return base(url, init)
      })
      const detail = await screen.findByRole('region', { name: '财务部' })
      const toggle = await within(detail).findByRole('switch', { name: /日报提醒/ })
      expect(toggle).not.toBeChecked()
      expect(within(detail).getByText(/提醒部门里的人在 #财务群 写今天做了什么/)).toBeInTheDocument()
      // 部门里有人不在频道里：写出来，不会自动加
      expect(within(detail).getByText('部门里有 2 人不在 #财务群 里，收不到提醒')).toBeInTheDocument()
      fireEvent.click(toggle)
      await waitFor(() => expect(callsTo(fetchMock, '/daily-report')).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, '/daily-report')[0])).toEqual({ on: true })
      await waitFor(() => expect(within(detail).getByRole('switch', { name: /日报提醒/ })).toBeChecked())

      // 改时间：离开输入框才保存，开关不变
      const time = within(detail).getByLabelText('提醒时间')
      expect(time).toHaveValue('17:30')
      fireEvent.change(time, { target: { value: '09:15' } })
      expect(callsTo(fetchMock, '/daily-report')).toHaveLength(1)
      fireEvent.blur(time)
      await waitFor(() => expect(callsTo(fetchMock, '/daily-report')).toHaveLength(2))
      expect(bodyOf(callsTo(fetchMock, '/daily-report')[1])).toEqual({ on: true, at: '09:15' })
    })

    it('a person link opens the employees tab with them picked', async () => {
      renderAt('/admin?person=u3', backend({ employees: [employee(), employee({ id: 'u3', displayName: 'Picked' })] }))
      await waitFor(() => expect(document.querySelector('.employee-panel.is-inline h2')).toHaveTextContent('Picked'))
    })

    it('creates a department with both names', async () => {
      const base = backend({ departments: [] })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url === '/api/admin/departments' && init?.method === 'POST') return { status: 201, body: dept('采购部', 'Purchasing') }
        return base(url, init)
      })
      expect(await screen.findByText('还没有部门')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: '新建部门' }))
      const dialog = (await screen.findByRole('heading', { name: '新建部门', hidden: true })).closest('dialog')!
      const submit = within(dialog).getByRole('button', { name: '保存', hidden: true })
      expect(submit).toBeDisabled()
      fireEvent.change(within(dialog).getByLabelText('中文名'), { target: { value: ' 采购部 ' } })
      fireEvent.change(within(dialog).getByLabelText('英文名'), { target: { value: 'Purchasing' } })
      fireEvent.click(submit)

      const created = () => fetchMock.mock.calls.filter(([url, init]) => url === '/api/admin/departments' && (init as RequestInit)?.method === 'POST')
      await waitFor(() => expect(created()).toHaveLength(1))
      expect(bodyOf(created()[0])).toEqual({ nameZh: '采购部', nameEn: 'Purchasing', icon: '' })
    })

    it('renames a department', async () => {
      const finance = dept('财务部', null, 2)
      const base = backend({ departments: [finance] })
      const { fetchMock } = renderAt('/admin?tab=departments', (url, init) => {
        if (url === `/api/admin/departments/${finance.id}` && init?.method === 'PUT') {
          return { status: 200, body: { ...finance, nameEn: 'Finance' } }
        }
        return base(url, init)
      })
      const detail = await screen.findByRole('region', { name: '财务部' })
      fireEvent.click(within(detail).getByRole('button', { name: '修改' }))
      const dialog = (await screen.findByRole('heading', { name: '修改 财务部', hidden: true })).closest('dialog')!
      expect(within(dialog).getByLabelText('中文名')).toHaveValue('财务部')
      fireEvent.change(within(dialog).getByLabelText('英文名'), { target: { value: 'Finance' } })
      fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))
      await waitFor(() => expect(callsTo(fetchMock, `/departments/${finance.id}`)).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, `/departments/${finance.id}`)[0])).toEqual({ nameZh: '财务部', nameEn: 'Finance', icon: '' })
    })
  })

  it('edit profile: one person in several departments, and which one is the main one', async () => {
    const finance = dept('财务部', 'Finance', 1)
    const sales = dept('销售部', 'Sales', 1)
    const design = dept('设计部', 'Design', 0)
    let saved = employee({ department: finance, departments: [finance, sales] })
    const all = [finance, sales, design]
    const base = backend({ employees: [saved], departments: all })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees') return { status: 200, body: [saved] }
      if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
        const departments = (bodyOf([url, init]).departmentIds as string[]).map((id) => all.find((d) => d.id === id)!)
        saved = { ...saved, department: departments[0], departments }
        return { status: 200, body: saved }
      }
      return base(url, init)
    })
    const field = await screen.findByRole('group', { name: '部门' })
    const rows = () => within(field).getAllByRole('listitem').map((li) => li.querySelector('.dept-picks-name')?.textContent)
    await waitFor(() => expect(rows()).toEqual(['财务部', '销售部']))
    expect(within(field).getByText('主部门').closest('li')).toHaveTextContent('财务部')
    // 名单上两个都写
    expect(screen.getByText('财务部、销售部')).toBeInTheDocument()

    await addDepartment(field, '设计部')
    fireEvent.click(within(field).getByRole('button', { name: '把 销售部 设为主部门' }))
    expect(rows()).toEqual(['销售部', '财务部', '设计部'])
    // 都选上了，没有能加的
    expect(within(field).queryByRole('button', { name: '加部门' })).toBeNull()
    fireEvent.click(within(field).getByRole('button', { name: '去掉 财务部' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/profile')[0]).departmentIds).toEqual([sales.id, design.id])
    await waitFor(() => expect(rows()).toEqual(['销售部', '设计部']))
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
  })

  describe('department picker', () => {
    const sales = dept(null, 'Sales', 1)
    const finance = dept(null, 'Finance', 2)
    const engineering = dept(null, 'Engineering', 1)
    const staff = [
      employee({ id: 'u2', displayName: 'Chen Chen', department: sales }),
      employee({ id: 'u3', displayName: 'Wang Fang', email: 'wang@example.com', department: finance }),
      employee({ id: 'u4', displayName: 'Li Si', email: 'li@example.com', department: finance }),
      employee({ id: 'u6', displayName: 'Qian Liu', email: 'qian@example.com', department: null }),
      employee({ id: 'u7', displayName: 'Sun Qi', email: 'sun@example.com', department: engineering }),
    ]
    const optionNames = (root: HTMLElement) =>
      within(root).queryAllByRole('option', { hidden: true }).map((o) => o.textContent)

    async function openAddDialog(departments = [sales, finance, engineering]) {
      const created = employee({ id: 'u9', displayName: 'New Hire', email: 'new@example.com', passwordSet: false })
      const base = backend({ employees: staff, departments })
      const view = renderAt('/admin?tab=employees', (url, init) => {
        if (url === '/api/admin/employees' && init?.method === 'POST') {
          return { status: 201, body: { employee: created, mailSent: true } }
        }
        return base(url, init)
      })
      await screen.findByText('Wang Fang')
      fireEvent.click(await screen.findByRole('button', { name: '添加员工' }))
      const dialog = (await screen.findByText('添加一位员工')).closest('dialog')!
      fireEvent.change(within(dialog).getByLabelText('显示名称'), { target: { value: 'New Hire' } })
      fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'new@example.com' } })
      const department = within(dialog).getByRole('combobox', { name: '部门', hidden: true })
      return { ...view, dialog, department }
    }

    it('is a pick-only list of the departments from the Departments page', async () => {
      const { dialog, department } = await openAddDialog()
      // 不是输入框：不能打字
      expect(department.tagName).not.toBe('INPUT')
      expect(dialog.querySelector('input[aria-autocomplete]')).toBeNull()
      expect(department).toHaveTextContent('未选择')
      expect(department).toHaveAttribute('aria-expanded', 'false')

      fireEvent.click(department)
      expect(department).toHaveAttribute('aria-expanded', 'true')
      // 第一项「未选择」，下面是「部门」页里的部门
      await waitFor(() => expect(optionNames(dialog)).toEqual(['未选择', 'Engineering', 'Finance', 'Sales']))
    })

    it('picking a department fills the box and is sent; 未选择 clears it', async () => {
      const { dialog, department, fetchMock } = await openAddDialog()

      await pickDepartment(dialog, 'Finance')
      expect(department).toHaveTextContent('Finance')
      expect(within(dialog).queryByRole('listbox', { hidden: true })).not.toBeInTheDocument()

      await pickDepartment(dialog, '未选择')
      expect(department).toHaveTextContent('未选择')
      await pickDepartment(dialog, 'Sales')
      fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))
      await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
      expect(bodyOf(posts(fetchMock)[0])).toMatchObject({ department: 'Sales' })
    })

    it('in Chinese only Chinese names show; a department without one shows the name it has', async () => {
      const tech = dept('技术部', 'TECHNOLOGY DEPARTMENT')
      const { dialog, department, fetchMock } = await openAddDialog([
        tech,
        dept('财务部', 'ACCOUNT & FINANCE DEPARTMENT'),
        dept(null, 'Logistics'),
      ])

      fireEvent.click(department)
      await waitFor(() => expect(optionNames(dialog)).toEqual(['未选择', '财务部', '技术部', 'Logistics']))
      expect(within(dialog).queryByText(/DEPARTMENT/)).not.toBeInTheDocument()

      fireEvent.click(within(dialog).getByRole('option', { name: '技术部', hidden: true }))
      expect(department).toHaveTextContent('技术部')
      fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))
      await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
      expect(bodyOf(posts(fetchMock)[0])).toMatchObject({ department: '技术部' })
    })

    it('in English only English names show', async () => {
      await i18n.changeLanguage('en')
      const base = backend({ me: me({ locale: 'en' }), employees: staff, departments: [dept('技术部', 'Technology'), dept('采购部')] })
      renderAt('/admin?tab=employees', base)
      fireEvent.click(await screen.findByRole('button', { name: 'Add employee' }))
      const dialog = (await screen.findByText('Add an employee')).closest('dialog')!
      fireEvent.click(within(dialog).getByRole('combobox', { name: 'Department', hidden: true }))
      // 没有英文名的用中文名顶上
      await waitFor(() => expect(optionNames(dialog)).toEqual(['None', 'Technology', '采购部']))
    })

    it('works from the keyboard: arrows open and move, Enter picks, Esc closes only the list', async () => {
      const { dialog, department } = await openAddDialog()
      await waitFor(() => expect(department).not.toHaveAttribute('aria-disabled'))
      department.focus()

      // 关着的时候 Enter 是打开，不交表单
      const enter = fireEvent.keyDown(department, { key: 'Enter' })
      expect(enter).toBe(false)
      await waitFor(() => expect(optionNames(dialog)).toEqual(['未选择', 'Engineering', 'Finance', 'Sales']))
      const options = () => within(dialog).getAllByRole('option', { hidden: true })
      expect(department).toHaveAttribute('aria-activedescendant', options()[0].id)
      fireEvent.keyDown(department, { key: 'ArrowDown' })
      fireEvent.keyDown(department, { key: 'ArrowDown' })
      expect(options()[2]).toHaveClass('is-active')
      fireEvent.keyDown(department, { key: 'ArrowUp' })
      fireEvent.keyDown(department, { key: 'ArrowUp' })
      fireEvent.keyDown(department, { key: 'ArrowUp' })
      // 到头了绕到最后一项
      expect(options()[3]).toHaveClass('is-active')

      const escape = fireEvent.keyDown(department, { key: 'Escape' })
      // 被拦下了：不会再传给弹窗，弹窗不关
      expect(escape).toBe(false)
      expect(within(dialog).queryByRole('listbox', { hidden: true })).not.toBeInTheDocument()

      fireEvent.keyDown(department, { key: 'ArrowDown' })
      fireEvent.keyDown(department, { key: 'ArrowDown' })
      fireEvent.keyDown(department, { key: ' ' })
      expect(department).toHaveTextContent('Engineering')
      expect(within(dialog).queryByRole('listbox', { hidden: true })).not.toBeInTheDocument()
      // 列表关着时 Esc 照常交给弹窗
      expect(fireEvent.keyDown(department, { key: 'Escape' })).toBe(true)
    })

    it('the manage panel offers the same departments and saves the pick', async () => {
      let saved = staff[0]
      const base = backend({ employees: staff, departments: [sales, finance, engineering] })
      const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
        if (url === '/api/admin/employees') return { status: 200, body: [saved, ...staff.slice(1)] }
        if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
          saved = { ...saved, department: sales, departments: [sales, engineering] }
          return { status: 200, body: saved }
        }
        return base(url, init)
      })

      const panel = await openPanel('Chen Chen')
      const department = within(panel).getByRole('group', { name: '部门', hidden: true })
      expect(department).toHaveTextContent('Sales')
      // 已经在的那个不再列出来
      fireEvent.click(within(department).getByRole('button', { name: '加部门', hidden: true }))
      await waitFor(() => expect(optionNames(panel)).toEqual(['Engineering', 'Finance']))
      fireEvent.click(within(panel).getByRole('option', { name: 'Engineering', hidden: true }))
      expect(department).toHaveTextContent('Engineering')
      fireEvent.click(within(panel).getByRole('button', { name: '保存', hidden: true }))

      await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, '/u2/profile')[0])).toEqual({ departmentIds: [sales.id, engineering.id], phone: '' })
    })
  })

  it('add employee leaves phone and department empty when not filled', async () => {
    const created = employee({ id: 'u9', displayName: 'New Hire', email: 'new@example.com', passwordSet: false })
    const base = backend({ employees: [employee()] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees' && init?.method === 'POST') {
        return { status: 201, body: { employee: created, mailSent: false } }
      }
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '添加员工' }))
    const dialog = (await screen.findByText('添加一位员工')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('显示名称'), { target: { value: 'New Hire' } })
    fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'new@example.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))

    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    expect(bodyOf(posts(fetchMock)[0])).toMatchObject({ phone: '', department: '' })
    expect(await screen.findByText(/邮件没发出去。在他的「管理」里点「重发临时密码」/)).toBeInTheDocument()
  })

  it('add employee explains a taken email', async () => {
    const answer = { status: 409, body: { code: 'email_taken' } as unknown }
    const base = backend({ employees: [employee()] })
    renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees' && init?.method === 'POST') return answer
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '添加员工' }))
    const dialog = (await screen.findByText('添加一位员工')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('显示名称'), { target: { value: 'New Hire' } })
    fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'new@example.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))
    const message = await within(dialog).findByText('这个邮箱已经有账号了')
    expect(message).toHaveClass('field-error')
    expect(within(dialog).getByLabelText('邮箱')).toHaveAttribute('aria-invalid', 'true')
  })

  it('change email', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    let lists = 0
    const base = backend({ employees: [employee()] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees' && (init?.method ?? 'GET') === 'GET') lists += 1
      if (url.endsWith('/u2/email') && init?.method === 'PUT') {
        return { status: 200, body: { employee: employee({ email: 'fixed@example.com' }), mailSent: true } }
      }
      return base(url, init)
    })

    fireEvent.click(within(await openPanel('Chen Chen')).getByRole('button', { name: '改邮箱', hidden: true }))
    const dialog = (await screen.findByText('修改 Chen Chen 的邮箱')).closest('dialog')!
    expect(within(dialog).getByLabelText('新邮箱')).toHaveValue('chen@example.com')
    fireEvent.change(within(dialog).getByLabelText('新邮箱'), { target: { value: 'fixed@example.com' } })
    const before = lists
    fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/email')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/email')[0])).toEqual({ email: 'fixed@example.com' })
    await waitFor(() => expect(lists).toBeGreaterThan(before))
    const panel = document.querySelector('dialog.employee-panel') as HTMLElement
    expect(await within(panel).findByText(/邮箱已改成 fixed@example\.com/)).toBeInTheDocument()
  })

  it('change email: only a different case is not a change', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee()] }))

    fireEvent.click(within(await openPanel('Chen Chen')).getByRole('button', { name: '改邮箱', hidden: true }))
    const dialog = (await screen.findByText('修改 Chen Chen 的邮箱')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('新邮箱'), { target: { value: 'Chen@Example.com' } })
    expect(within(dialog).getByRole('button', { name: '保存', hidden: true })).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('新邮箱'), { target: { value: 'other@example.com' } })
    expect(within(dialog).getByRole('button', { name: '保存', hidden: true })).toBeEnabled()
  })

  it('send reset link or a new temporary password', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    const base = backend({
      employees: [
        employee({ id: 'u2', displayName: 'No Pass', passwordSet: false, lastSignInAt: null }),
        employee({ id: 'u3', displayName: 'Has Pass' }),
      ],
    })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url.endsWith('/send-password-link') && init?.method === 'POST') return { status: 200, body: { mailSent: true } }
      return base(url, init)
    })

    await screen.findByText('No Pass')
    expect(screen.getByText('还没改临时密码')).toBeInTheDocument()

    const panel = await openPanel('Has Pass')
    fireEvent.click(within(panel).getByRole('button', { name: '发重设密码链接', hidden: true }))
    const dialog = (await screen.findByText('给 Has Pass 发重设密码链接？')).closest('dialog')!
    expect(callsTo(fetchMock, '/send-password-link')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: '确认发送', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u3/send-password-link')).toHaveLength(1))
    // 面板挡着列表：提示在面板里也有
    expect(await within(panel).findByText(/已发到 chen@example\.com/)).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole('button', { name: '关闭', hidden: true }))

    const other = await openPanel('No Pass')
    expect(within(other).getByText('他还在用临时密码。可以重发一个新的到他的邮箱')).toBeInTheDocument()
    fireEvent.click(within(other).getByRole('button', { name: '重发临时密码', hidden: true }))
    const second = (await screen.findByText('给 No Pass 重发临时密码？')).closest('dialog')!
    fireEvent.click(within(second).getByRole('button', { name: '确认发送', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/u2/send-password-link')).toHaveLength(1))
  })

  it('no usernames or superadmin wording', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    renderAt('/admin?tab=employees', backend({ employees: [employee({ id: 'u1', displayName: 'Boss', superadmin: true })] }))

    await screen.findByText('Boss')
    // 设置左栏也可能先画出名字：等表格里的邮箱出来
    expect(await screen.findByText('chen@example.com')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('用户名')
    expect(document.body.textContent).not.toContain('超级管理员')
    expect(screen.getByText('管理员', { selector: '.badge' })).toBeInTheDocument()
  })

  it('a super admin is marked and cannot be disabled, deleted, demoted or have their email changed', async () => {
    // 手机上是员工表（每行一个启用开关、「管理」弹出面板）
    stubViewport(true)
    renderAt(
      '/admin?tab=employees',
      backend({
        employees: [
          employee({ id: 'u1', displayName: 'Boss', superadmin: true }),
          employee({ id: 'u2', displayName: 'Top', superadmin: true, platformAdmin: true }),
        ],
      }),
    )

    await screen.findByText('Top', { selector: '.admin-name-text' })
    expect(screen.getByText('超级管理员', { selector: '.badge' })).toBeInTheDocument()
    const switches = screen.getAllByRole('switch', { name: '启用' })
    expect(switches[1]).toBeDisabled()

    const panel = await openPanel('Top')
    expect(within(panel).getByText('超级管理员', { selector: '.badge' })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: '改邮箱', hidden: true })).toBeDisabled()
    expect(within(panel).getByRole('switch', { name: /^管理员/, hidden: true })).toBeDisabled()
    expect(within(panel).queryByRole('button', { name: /^删除 Top/, hidden: true })).not.toBeInTheDocument()
    // 名字、部门、电话照样能改
    expect(within(panel).getByLabelText('显示名称')).not.toBeDisabled()
  })

  it('a super admin can still change their own email', async () => {
    renderAt(
      '/admin?tab=employees',
      backend({
        me: me({ platformAdmin: true }),
        employees: [employee({ id: 'u1', displayName: 'Boss', superadmin: true, platformAdmin: true })],
      }),
    )
    const panel = await openPanel('Boss')
    expect(within(panel).getByRole('button', { name: '改邮箱', hidden: true })).not.toBeDisabled()
  })

  it('storage on desktop: a dashboard with totals, nearly full, how full, and every row adjustable', async () => {
    renderAt('/admin?tab=storage', backend())
    expect(await screen.findByRole('heading', { name: '空间', level: 2 })).toBeInTheDocument()
    // 快满了：Full Person 用了 95%，标红，有「调整」
    const attention = screen.getByRole('region', { name: '快满了' })
    expect(within(attention).getByText('Full Person')).toBeInTheDocument()
    expect(within(attention).getByText('95%')).toHaveClass('is-full')
    expect(within(attention).queryByText('Sales Team')).toBeNull()
    // 用量分布：一个 90% 以上
    const buckets = screen.getByRole('region', { name: '用量分布' })
    expect(within(buckets).getByText('90% 以上').parentElement).toHaveTextContent('1')
    // 所有人和团队：筛「团队」只剩团队，搜不到就说没有
    const all = screen.getByRole('region', { name: '所有人和团队' })
    expect(within(all).getByText('团队 · 3 个频道')).toBeInTheDocument()
    fireEvent.click(within(all).getByRole('button', { name: /^团队/ }))
    expect(within(all).queryByText('Full Person')).toBeNull()
    expect(within(all).getByText('Sales Team')).toBeInTheDocument()
    fireEvent.change(within(all).getByRole('searchbox', { name: '按名字找' }), { target: { value: 'zzz' } })
    expect(within(all).getByText('没有要显示的')).toBeInTheDocument()
    // 调整：弹窗里是原来的空间表单
    fireEvent.click(within(attention).getByRole('button', { name: '调整 Full Person 的空间' }))
    expect(await screen.findByRole('spinbutton', { name: '空间（GB）', hidden: true })).toBeInTheDocument()
  })

  it('sticker editor is a switch in the employee role section; the old stickers tab opens employees', async () => {
    const { fetchMock } = renderAt(
      '/admin?tab=stickers',
      backend({
        employees: [
          employee({ id: 'u2', displayName: 'Amy Editor' }),
          employee({ id: 'u3', displayName: 'Bob Plain', email: 'bob@example.com' }),
          employee({ id: 'u4', displayName: 'Cat Boss', superadmin: true }),
        ],
        stickerEditors: ['u2'],
      }),
    )
    // 没有单独的「贴纸」分页了，旧地址落在员工页
    const list = await screen.findByRole('region', { name: '员工名单' })
    expect(screen.queryByRole('tab', { name: /贴纸/ })).toBeNull()
    // 名单上能筛出贴纸编辑
    fireEvent.click(await within(list).findByRole('button', { name: /贴纸编辑\s*1/ }))
    expect(within(list).getByText('Amy Editor')).toBeInTheDocument()
    expect(within(list).queryByText('Bob Plain')).toBeNull()
    fireEvent.click(within(list).getByRole('button', { name: /全部\s*3/ }))
    // 管理员本来就能管：开着、拨不动
    let panel = await openPanel('Cat Boss')
    const bossSwitch = within(panel).getByRole('switch', { name: /贴纸编辑/ })
    expect(bossSwitch).toBeChecked()
    expect(bossSwitch).toBeDisabled()
    expect(within(panel).getByText('管理员，本来就能管')).toBeInTheDocument()
    // Bob 不是编辑，打开开关
    panel = await openPanel('Bob Plain')
    const bobSwitch = within(panel).getByRole('switch', { name: /贴纸编辑/ })
    expect(bobSwitch).not.toBeChecked()
    fireEvent.click(bobSwitch)
    await waitFor(() => expect(callsTo(fetchMock, '/api/stickers/editors/u3')).toHaveLength(1))
    expect((callsTo(fetchMock, '/api/stickers/editors/u3')[0][1] as RequestInit).method).toBe('PUT')
  })

  it('sends non-admins away', async () => {
    const { router } = renderAt('/admin', backend({ me: me({ role: 'employee' }) }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })
})
