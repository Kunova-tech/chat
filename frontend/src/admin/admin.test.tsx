import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import type { Application, Employee } from '../api/admin'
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

const application = (patch: Partial<Application> = {}): Application => ({
  id: 'a1',
  displayName: 'HONG MING SOON',
  email: 'hms@example.com',
  locale: 'zh-CN',
  appliedAt: '2026-12-04T08:00:00Z',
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
  applications?: Application[]
  employees?: Employee[]
  approve?: { status: number; body: unknown }
}

/** 假后端：批准和拒绝以后申请从列表里消失 */
function backend(opts: Backend = {}) {
  let applications = opts.applications ?? []
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') return { status: 200, body: opts.me ?? me() }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/admin/applications') return { status: 200, body: applications }
    if (url === '/api/admin/employees') return { status: 200, body: opts.employees ?? [] }
    const approve = url.match(/^\/api\/admin\/applications\/([^/]+)\/approve$/)
    if (approve && method === 'POST') {
      applications = applications.filter((a) => a.id !== approve[1])
      return opts.approve ?? { status: 200, body: { userId: 'n1', mailSent: true } }
    }
    const reject = url.match(/^\/api\/admin\/applications\/([^/]+)\/reject$/)
    if (reject && method === 'POST') {
      applications = applications.filter((a) => a.id !== reject[1])
      return { status: 204 }
    }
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

  it('approve has no username box', async () => {
    const { fetchMock } = renderAt('/admin', backend({ applications: [application()] }))

    await screen.findByText('HONG MING SOON')
    expect(screen.queryByLabelText(/用户名/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '批准' }))

    await waitFor(() => expect(callsTo(fetchMock, '/a1/approve')).toHaveLength(1))
    expect((callsTo(fetchMock, '/a1/approve')[0][1] as RequestInit).body).toBeUndefined()
    expect(await screen.findByText(/已批准，设置密码的链接发到 hms@example\.com/)).toBeInTheDocument()
    expect(await screen.findByText('没有等审核的申请')).toBeInTheDocument()
  })

  it('mail failure is shown with a resend hint', async () => {
    const base = backend({
      applications: [application()],
      approve: { status: 200, body: { userId: 'n1', mailSent: false } },
    })
    const { fetchMock } = renderAt('/admin', (url, init) => {
      if (url.endsWith('/n1/send-password-link') && init?.method === 'POST') return { status: 200, body: { mailSent: true } }
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '批准' }))

    expect(await screen.findByText(/邮件没发出去/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重发' }))
    await waitFor(() => expect(callsTo(fetchMock, '/n1/send-password-link')).toHaveLength(1))
    expect(await screen.findByText(/已重发，设置密码的链接发到 hms@example\.com/)).toBeInTheDocument()
  })

  it('reject asks first', async () => {
    const { fetchMock } = renderAt('/admin', backend({ applications: [application()] }))

    fireEvent.click(await screen.findByRole('button', { name: '拒绝' }))
    expect(callsTo(fetchMock, '/a1/reject')).toHaveLength(0)

    const dialog = (await screen.findByText('拒绝 HONG MING SOON 的申请？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认拒绝', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/a1/reject')).toHaveLength(1))
  })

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
    expect(screen.getByText('还没设密码')).toBeInTheDocument()
    expect(screen.getByText(/^最后登录 /)).toBeInTheDocument()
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
    fireEvent.click(screen.getByRole('button', { name: '已停用' }))
    expect(screen.queryByText('Chen Chen')).not.toBeInTheDocument()
    expect(screen.getByText('Gone')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '全部' }))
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

  it('edit profile: name, department, job title and phone save together', async () => {
    let saved = employee({ department: '财务部', jobTitle: null, phone: null })
    const base = backend({ employees: [saved] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees') return { status: 200, body: [saved] }
      if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
        saved = { ...saved, ...JSON.parse(init.body as string) }
        return { status: 200, body: saved }
      }
      if (url.endsWith('/employees/u2') && init?.method === 'PATCH') {
        saved = { ...saved, ...JSON.parse(init.body as string) }
        return { status: 200, body: saved }
      }
      return base(url, init)
    })

    expect(await screen.findByText('财务部')).toBeInTheDocument()
    const panel = await openPanel('Chen Chen')
    const save = within(panel).getByRole('button', { name: '保存', hidden: true })
    expect(save).toBeDisabled()
    expect(within(panel).getByLabelText('部门')).toHaveValue('财务部')
    fireEvent.change(within(panel).getByLabelText('职位'), { target: { value: ' 经理 ' } })
    fireEvent.change(within(panel).getByLabelText('电话'), { target: { value: 'abc' } })
    expect(within(panel).getByText('电话只能有数字、空格和 + - ( )')).toBeInTheDocument()
    expect(save).toBeDisabled()
    fireEvent.change(within(panel).getByLabelText('电话'), { target: { value: '012-345 6789' } })
    fireEvent.click(save)

    await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/profile')[0])).toEqual({ department: '财务部', jobTitle: '经理', phone: '012-345 6789' })
    // 名字没改：不调改名
    expect(callsTo(fetchMock, '/employees/u2')).toHaveLength(0)
    expect(await screen.findByText('经理 · 财务部')).toBeInTheDocument()

    fireEvent.change(within(panel).getByLabelText('真名'), { target: { value: 'Chen Fixed' } })
    fireEvent.click(save)
    await waitFor(() => expect(callsTo(fetchMock, '/employees/u2')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/employees/u2')[0])).toEqual({ displayName: 'Chen Fixed' })
    expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1)
  })

  it('rail shows admin only to admins', async () => {
    const first = renderAt('/profile', backend({ me: me({ role: 'employee' }) }))
    await screen.findByRole('button', { name: '打开我的菜单' })
    expect(screen.queryByRole('link', { name: '管理后台' })).not.toBeInTheDocument()
    expect(first.fetchMock).toBeDefined()
  })

  it('avatar menu shows admin to admins', async () => {
    const { router } = renderAt('/profile', backend())
    fireEvent.click(await screen.findByRole('button', { name: '打开我的菜单' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '管理后台' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
  })

  it('falls back to applications for an unknown tab', async () => {
    renderAt('/admin?tab=nope', backend({ applications: [application()] }))
    expect(await screen.findByRole('button', { name: '批准' })).toBeInTheDocument()
  })

  it('refetches the applications when approve finds the application gone', async () => {
    // 别的管理员刚处理掉了这条申请：服务器回 404，列表重新拉，过时的那一行消失
    let lists = 0
    let gone = false
    const base = backend({ applications: [application()] })
    renderAt('/admin', (url, init) => {
      if (url === '/api/admin/applications') {
        lists += 1
        if (gone) return { status: 200, body: [] }
      }
      if (url.endsWith('/a1/approve')) {
        gone = true
        return { status: 404, body: { code: 'application_not_found' } }
      }
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '批准' }))

    await waitFor(() => expect(lists).toBeGreaterThan(1))
    expect(await screen.findByText('没有等审核的申请')).toBeInTheDocument()
  })

  it('edit dialog starts from the current details after cancel', async () => {
    renderAt('/admin', backend({ applications: [application()] }))

    fireEvent.click(await screen.findByRole('button', { name: '修改' }))
    let dialog = (await screen.findByText('修改申请人信息')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('真名'), { target: { value: 'Typo Name' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '取消', hidden: true }))

    fireEvent.click(screen.getByRole('button', { name: '修改' }))
    dialog = (await screen.findByText('修改申请人信息')).closest('dialog')!
    expect(within(dialog).getByLabelText('真名')).toHaveValue('HONG MING SOON')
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
    fireEvent.change(within(dialog).getByLabelText('真名'), { target: { value: 'New Hire' } })
    fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'new@example.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))

    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    expect(bodyOf(posts(fetchMock)[0])).toEqual({
      displayName: 'New Hire',
      email: 'new@example.com',
      locale: 'zh-CN',
    })
    expect(await screen.findByText(/已添加 New Hire，设置密码的链接发到 new@example\.com/)).toBeInTheDocument()
  })

  it('add employee explains a pending application and a taken email', async () => {
    let answer = { status: 409, body: { code: 'application_pending' } as unknown }
    const base = backend({ employees: [employee()] })
    renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees' && init?.method === 'POST') return answer
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '添加员工' }))
    const dialog = (await screen.findByText('添加一位员工')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('真名'), { target: { value: 'New Hire' } })
    fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'new@example.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))

    expect(await within(dialog).findByText('这个邮箱正在申请，去「申请」里批准')).toBeInTheDocument()

    answer = { status: 409, body: { code: 'email_taken' } }
    fireEvent.click(within(dialog).getByRole('button', { name: '添加', hidden: true }))
    const message = await within(dialog).findByText('这个邮箱已经是员工了')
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

  it('send link', async () => {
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
    expect(screen.getByText('还没设密码')).toBeInTheDocument()

    const panel = await openPanel('Has Pass')
    fireEvent.click(within(panel).getByRole('button', { name: '发重设密码链接', hidden: true }))
    const dialog = (await screen.findByText('给 Has Pass 发重设密码链接？')).closest('dialog')!
    expect(callsTo(fetchMock, '/send-password-link')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: '确认发送', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u3/send-password-link')).toHaveLength(1))
    // 面板挡着列表：提示在面板里也有
    expect(await within(panel).findByText(/链接已发到 chen@example\.com/)).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole('button', { name: '关闭', hidden: true }))

    const other = await openPanel('No Pass')
    fireEvent.click(within(other).getByRole('button', { name: '重发设置密码链接', hidden: true }))
    const second = (await screen.findByText('给 No Pass 重发设置密码链接？')).closest('dialog')!
    fireEvent.click(within(second).getByRole('button', { name: '确认发送', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/u2/send-password-link')).toHaveLength(1))
  })

  it('no usernames or superadmin wording', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee({ id: 'u1', displayName: 'Boss', superadmin: true })] }))

    await screen.findByText('Boss')
    expect(screen.getByText('chen@example.com')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('用户名')
    expect(document.body.textContent).not.toContain('超级管理员')
    expect(screen.getByText('管理员', { selector: '.badge' })).toBeInTheDocument()
  })

  it('sends non-admins away', async () => {
    const { router } = renderAt('/admin', backend({ me: me({ role: 'employee' }) }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })
})
