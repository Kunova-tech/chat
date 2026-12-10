import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import type { DepartmentRow, Employee } from '../api/admin'
import i18n from '../i18n'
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
}

let deptSeq = 0
/** 一个部门（中文名、英文名，没有的写 null） */
const dept = (nameZh: string | null, nameEn: string | null = null, memberCount = 0): DepartmentRow => ({
  id: `d${++deptSeq}`,
  nameZh,
  nameEn,
  memberCount,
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
    if (url.match(/^\/api\/admin\/employees\/[^/]+\/(disable|enable)$/) && method === 'POST') return { status: 204 }
    return { status: 404, body: { code: 'unknown' } }
  }
}

/** 点某人那一行的「管理」，返回打开的管理面板 */
async function openPanel(name: string) {
  const row = (await screen.findByText(name, { selector: '.admin-name' })).closest('tr')!
  fireEvent.click(within(row).getByRole('button', { name: '管理' }))
  await waitFor(() => expect(document.querySelector('dialog.employee-panel')).not.toBeNull())
  return document.querySelector('dialog.employee-panel') as HTMLElement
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
    renderAt('/admin?tab=employees', backend({ employees: [employee()] }))

    await screen.findByText('Chen Chen')
    // 列表上只有开关和「管理」
    expect(screen.queryByRole('button', { name: '改名' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '改邮箱' })).not.toBeInTheDocument()
    const panel = await openPanel('Chen Chen')
    for (const name of ['改邮箱', '发重设密码链接', '删除照片', '删除 Chen Chen…']) {
      expect(within(panel).getByRole('button', { name, hidden: true })).toBeInTheDocument()
    }
    expect(within(panel).getByRole('switch', { name: /管理员/, hidden: true })).not.toBeChecked()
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

  it('own panel has no delete and the admin switch is locked', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee({ id: 'u1', displayName: 'Boss', superadmin: true })] }))

    const panel = await openPanel('Boss')
    expect(within(panel).queryByRole('button', { name: /^删除 Boss/, hidden: true })).not.toBeInTheDocument()
    expect(within(panel).getByRole('switch', { name: /管理员/, hidden: true })).toBeDisabled()
    expect(within(panel).getByRole('button', { name: '发重设密码链接', hidden: true })).toBeInTheDocument()
  })

  it('edit profile: name, department and phone save together (no job title)', async () => {
    let saved = employee({ department: dept('财务部', 'Finance'), phone: null })
    const base = backend({ employees: [saved] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees') return { status: 200, body: [saved] }
      if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
        const body = JSON.parse(init.body as string)
        saved = { ...saved, phone: body.phone, department: dept(body.department) }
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
    expect(within(panel).getByLabelText('部门')).toHaveValue('财务部')
    expect(within(panel).queryByLabelText('职位')).not.toBeInTheDocument()
    fireEvent.change(within(panel).getByLabelText('部门'), { target: { value: ' 会计部 ' } })
    fireEvent.change(within(panel).getByLabelText('电话'), { target: { value: 'abc' } })
    expect(within(panel).getByText('电话只能有数字、空格和 + - ( )')).toBeInTheDocument()
    expect(save).toBeDisabled()
    fireEvent.change(within(panel).getByLabelText('电话'), { target: { value: '012-345 6789' } })
    fireEvent.click(save)

    await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/profile')[0])).toEqual({ department: '会计部', phone: '012-345 6789' })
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
  it('admin is its own page, not inside settings', async () => {
    renderAt('/settings/profile', backend())
    const nav = await screen.findByRole('navigation', { name: '设置分类' })
    const links = await within(nav).findAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['个人资料', '通知', '外观', '关于'])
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

  it('make admin asks first', async () => {
    const base = backend({ employees: [employee()] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url.endsWith('/u2/superadmin') && init?.method === 'PUT') return { status: 204 }
      return base(url, init)
    })

    const panel = await openPanel('Chen Chen')
    fireEvent.click(within(panel).getByRole('switch', { name: /管理员/, hidden: true }))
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
    const base = backend({ employees: [employee()] })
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
    fireEvent.change(within(dialog).getByLabelText('部门'), { target: { value: '采购部' } })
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
    const inputs = [...dialog.querySelectorAll('.admin-form-two input')]
    expect(inputs).toEqual(order)
  })

  describe('departments page', () => {
    it('lists both names and the head count, and only empty departments can be deleted', async () => {
      const used = dept('财务部', 'Finance', 3)
      const empty = dept(null, 'Logistics', 0)
      renderAt('/admin?tab=departments', backend({ departments: [used, empty] }))

      expect(await screen.findByRole('tab', { name: '部门', selected: true })).toBeInTheDocument()
      const usedRow = (await screen.findByText('财务部')).closest('tr')!
      expect(within(usedRow).getByText('Finance')).toBeInTheDocument()
      expect(within(usedRow).getByText('3')).toBeInTheDocument()
      expect(within(usedRow).getByRole('button', { name: '删除' })).toBeDisabled()
      const emptyRow = screen.getByText('Logistics').closest('tr')!
      expect(within(emptyRow).getByText('未填')).toBeInTheDocument()
      expect(within(emptyRow).getByRole('button', { name: '删除' })).toBeEnabled()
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
      expect(bodyOf(created()[0])).toEqual({ nameZh: '采购部', nameEn: 'Purchasing' })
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
      const row = (await screen.findByText('财务部')).closest('tr')!
      fireEvent.click(within(row).getByRole('button', { name: '修改' }))
      const dialog = (await screen.findByRole('heading', { name: '修改 财务部', hidden: true })).closest('dialog')!
      expect(within(dialog).getByLabelText('中文名')).toHaveValue('财务部')
      fireEvent.change(within(dialog).getByLabelText('英文名'), { target: { value: 'Finance' } })
      fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))
      await waitFor(() => expect(callsTo(fetchMock, `/departments/${finance.id}`)).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, `/departments/${finance.id}`)[0])).toEqual({ nameZh: '财务部', nameEn: 'Finance' })
    })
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
      // 等部门列表到了（点开看到选项再关上），后面的测试从关着的下拉开始
      const department = within(dialog).getByLabelText('部门')
      fireEvent.click(department)
      await within(dialog).findAllByRole('option', { hidden: true })
      fireEvent.blur(department)
      return { ...view, dialog }
    }

    it('offers the departments from the Departments page', async () => {
      const { dialog } = await openAddDialog()
      const department = within(dialog).getByLabelText('部门')
      expect(department).toHaveAttribute('role', 'combobox')
      expect(department).toHaveAttribute('aria-expanded', 'false')

      fireEvent.click(department)
      expect(department).toHaveAttribute('aria-expanded', 'true')
      await waitFor(() => expect(optionNames(dialog)).toEqual(['Engineering', 'Finance', 'Sales']))
    })

    it('picking a suggestion fills the field and is sent', async () => {
      const { dialog, fetchMock } = await openAddDialog()
      const department = within(dialog).getByLabelText('部门')

      fireEvent.click(department)
      fireEvent.click(await within(dialog).findByRole('option', { name: 'Finance', hidden: true }))

      expect(department).toHaveValue('Finance')
      expect(within(dialog).queryByRole('listbox', { hidden: true })).not.toBeInTheDocument()
      fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))
      await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
      expect(bodyOf(posts(fetchMock)[0])).toMatchObject({ department: 'Finance' })
    })

    it('in Chinese only Chinese names show; a department without one shows the name it has', async () => {
      const tech = dept('技术部', 'TECHNOLOGY DEPARTMENT')
      const { dialog, fetchMock } = await openAddDialog([tech, dept('财务部', 'ACCOUNT & FINANCE DEPARTMENT'), dept(null, 'Logistics')])
      const department = within(dialog).getByLabelText('部门')

      fireEvent.click(department)
      await waitFor(() => expect(optionNames(dialog)).toEqual(['财务部', '技术部', 'Logistics']))
      // 中文名下面没有英文小字
      expect(dialog.querySelector('.select-menu-hint')).toBeNull()
      expect(within(dialog).queryByText(/DEPARTMENT/)).not.toBeInTheDocument()

      fireEvent.click(within(dialog).getByRole('option', { name: '技术部', hidden: true }))
      expect(department).toHaveValue('技术部')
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
      fireEvent.click(within(dialog).getByLabelText('Department'))
      // 没有英文名的用中文名顶上
      await waitFor(() => expect(optionNames(dialog)).toEqual(['Technology', '采购部']))
    })

    it('a new department can be typed, and typing filters the suggestions', async () => {
      const { dialog, fetchMock } = await openAddDialog()
      const department = within(dialog).getByLabelText('部门')

      fireEvent.change(department, { target: { value: 'in' } })
      expect(optionNames(dialog)).toEqual(['Engineering', 'Finance'])
      fireEvent.change(department, { target: { value: ' 法务部 ' } })
      expect(within(dialog).queryByRole('listbox', { hidden: true })).not.toBeInTheDocument()
      expect(department).toHaveValue(' 法务部 ')

      fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))
      await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
      expect(bodyOf(posts(fetchMock)[0])).toMatchObject({ department: '法务部' })
    })

    it('works from the keyboard: arrows move, Enter picks, Esc closes only the list', async () => {
      const { dialog } = await openAddDialog()
      const department = within(dialog).getByLabelText('部门')

      fireEvent.keyDown(department, { key: 'ArrowDown' })
      expect(optionNames(dialog)).toEqual(['Engineering', 'Finance', 'Sales'])
      expect(department).toHaveAttribute('aria-activedescendant', within(dialog).getAllByRole('option', { hidden: true })[0].id)
      fireEvent.keyDown(department, { key: 'ArrowDown' })
      fireEvent.keyDown(department, { key: 'ArrowDown' })
      fireEvent.keyDown(department, { key: 'ArrowDown' })
      // 到头了绕回第一项
      expect(within(dialog).getAllByRole('option', { hidden: true })[0]).toHaveClass('is-active')
      fireEvent.keyDown(department, { key: 'ArrowUp' })
      expect(within(dialog).getAllByRole('option', { hidden: true })[2]).toHaveClass('is-active')

      const escape = fireEvent.keyDown(department, { key: 'Escape' })
      // 被拦下了：不会再传给弹窗，弹窗不关
      expect(escape).toBe(false)
      expect(within(dialog).queryByRole('listbox', { hidden: true })).not.toBeInTheDocument()

      fireEvent.keyDown(department, { key: 'ArrowDown' })
      fireEvent.keyDown(department, { key: 'ArrowDown' })
      fireEvent.keyDown(department, { key: 'Enter' })
      expect(department).toHaveValue('Finance')
      expect(within(dialog).queryByRole('listbox', { hidden: true })).not.toBeInTheDocument()
      // 没有选中的项时 Esc 和 Enter 不被拦（弹窗、表单照常处理）
      expect(fireEvent.keyDown(department, { key: 'Escape' })).toBe(true)
    })

    it('empty department is fine', async () => {
      const { dialog, fetchMock } = await openAddDialog()

      fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))
      await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
      expect(bodyOf(posts(fetchMock)[0])).toMatchObject({ department: '' })
    })

    it('the manage panel offers the same suggestions and saves the pick', async () => {
      let saved = staff[0]
      const base = backend({ employees: staff, departments: [sales, finance, engineering] })
      const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
        if (url === '/api/admin/employees') return { status: 200, body: [saved, ...staff.slice(1)] }
        if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
          saved = { ...saved, department: engineering }
          return { status: 200, body: saved }
        }
        return base(url, init)
      })

      const panel = await openPanel('Chen Chen')
      const department = within(panel).getByLabelText('部门')
      expect(department).toHaveValue('Sales')
      fireEvent.click(department)
      await waitFor(() => expect(optionNames(panel)).toEqual(['Engineering', 'Finance', 'Sales']))
      fireEvent.click(within(panel).getByRole('option', { name: 'Engineering', hidden: true }))
      expect(department).toHaveValue('Engineering')
      fireEvent.click(within(panel).getByRole('button', { name: '保存', hidden: true }))

      await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, '/u2/profile')[0])).toEqual({ department: 'Engineering', phone: '' })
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
    renderAt('/admin?tab=employees', backend({ employees: [employee({ id: 'u1', displayName: 'Boss', superadmin: true })] }))

    await screen.findByText('Boss')
    // 设置左栏也可能先画出名字：等表格里的邮箱出来
    expect(await screen.findByText('chen@example.com')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('用户名')
    expect(document.body.textContent).not.toContain('超级管理员')
    expect(screen.getByText('管理员', { selector: '.badge' })).toBeInTheDocument()
  })

  it('a super admin is marked and cannot be disabled, deleted, demoted or have their email changed', async () => {
    renderAt(
      '/admin?tab=employees',
      backend({
        employees: [
          employee({ id: 'u1', displayName: 'Boss', superadmin: true }),
          employee({ id: 'u2', displayName: 'Top', superadmin: true, platformAdmin: true }),
        ],
      }),
    )

    await screen.findByText('Top', { selector: '.admin-name' })
    expect(screen.getByText('超级管理员', { selector: '.badge' })).toBeInTheDocument()
    const switches = screen.getAllByRole('switch', { name: '启用' })
    expect(switches[1]).toBeDisabled()

    const panel = await openPanel('Top')
    expect(within(panel).getByText('超级管理员', { selector: '.badge' })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: '改邮箱', hidden: true })).toBeDisabled()
    expect(within(panel).getByRole('switch', { name: /管理员/, hidden: true })).toBeDisabled()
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

  it('sends non-admins away', async () => {
    const { router } = renderAt('/admin', backend({ me: me({ role: 'employee' }) }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })
})
