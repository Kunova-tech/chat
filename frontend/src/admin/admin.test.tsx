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

  it('disable asks first and the own row has no disable', async () => {
    const { fetchMock } = renderAt(
      '/admin?tab=employees',
      backend({
        employees: [
          employee({ id: 'u1', displayName: 'Boss', superadmin: true }),
          employee({ id: 'u2', displayName: 'Chen Chen' }),
        ],
      }),
    )

    await screen.findByText('Chen Chen')
    expect(screen.getAllByRole('button', { name: '停用' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '取消管理员' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '停用' }))
    expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(0)

    const dialog = (await screen.findByText('停用 Chen Chen？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(1))
  })

  it('admin removes a photo', async () => {
    const base = backend({
      employees: [employee({ avatarUrl: '/api/users/u2/avatar/0123456789' }), employee({ id: 'u3', displayName: 'Wang Fang' })],
    })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url.endsWith('/u2/avatar') && init?.method === 'DELETE') return { status: 204 }
      return base(url, init)
    })

    await screen.findByText('Wang Fang')
    // 只有有照片的那一行有「删除照片」
    expect(screen.getAllByRole('button', { name: '删除照片' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '删除照片' }))
    expect(callsTo(fetchMock, '/u2/avatar')).toHaveLength(0)

    const dialog = (await screen.findByText('删除 Chen Chen 的头像照片？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/avatar')).toHaveLength(1))
    expect((callsTo(fetchMock, '/u2/avatar')[0][1] as RequestInit).method).toBe('DELETE')
    expect(callsTo(fetchMock, '/u2/avatar')[0][0]).toBe('/api/admin/employees/u2/avatar')
  })

  it('edit profile: department, job title and phone, shown under the email afterwards', async () => {
    let saved = employee({ department: '财务部', jobTitle: null, phone: null })
    const base = backend({ employees: [saved] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/admin/employees') return { status: 200, body: [saved] }
      if (url.endsWith('/u2/profile') && init?.method === 'PUT') {
        saved = { ...saved, ...JSON.parse(init.body as string) }
        return { status: 200, body: saved }
      }
      return base(url, init)
    })

    expect(await screen.findByText('财务部')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }))
    const dialog = (await screen.findByText('编辑 Chen Chen 的资料')).closest('dialog')!
    expect(within(dialog).getByLabelText('部门')).toHaveValue('财务部')
    fireEvent.change(within(dialog).getByLabelText('职位'), { target: { value: ' 经理 ' } })
    fireEvent.change(within(dialog).getByLabelText('电话'), { target: { value: 'abc' } })
    expect(within(dialog).getByText('电话只能有数字、空格和 + - ( )')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '保存', hidden: true })).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('电话'), { target: { value: '012-345 6789' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/profile')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/profile')[0])).toEqual({ department: '财务部', jobTitle: '经理', phone: '012-345 6789' })
    expect(await screen.findByText('经理 · 财务部')).toBeInTheDocument()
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

    fireEvent.click(await screen.findByRole('button', { name: '设为管理员' }))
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

    fireEvent.click(await screen.findByRole('button', { name: '改邮箱' }))
    const dialog = (await screen.findByText('修改 Chen Chen 的邮箱')).closest('dialog')!
    expect(within(dialog).getByLabelText('新邮箱')).toHaveValue('chen@example.com')
    fireEvent.change(within(dialog).getByLabelText('新邮箱'), { target: { value: 'fixed@example.com' } })
    const before = lists
    fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/email')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/email')[0])).toEqual({ email: 'fixed@example.com' })
    await waitFor(() => expect(lists).toBeGreaterThan(before))
    expect(await screen.findByText(/邮箱已改成 fixed@example\.com/)).toBeInTheDocument()
  })

  it('change email: only a different case is not a change', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee()] }))

    fireEvent.click(await screen.findByRole('button', { name: '改邮箱' }))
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
    expect(screen.getAllByRole('button', { name: '重发设置密码链接' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: '发重设密码链接' })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '发重设密码链接' }))
    const dialog = (await screen.findByText('给 Has Pass 发重设密码链接？')).closest('dialog')!
    expect(callsTo(fetchMock, '/send-password-link')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: '确认发送', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u3/send-password-link')).toHaveLength(1))
    expect(await screen.findByText(/链接已发到 chen@example\.com/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重发设置密码链接' }))
    const second = (await screen.findByText('给 No Pass 重发设置密码链接？')).closest('dialog')!
    fireEvent.click(within(second).getByRole('button', { name: '确认发送', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/u2/send-password-link')).toHaveLength(1))
  })

  it('own row shows the send-link button', async () => {
    renderAt('/admin?tab=employees', backend({ employees: [employee({ id: 'u1', displayName: 'Boss', superadmin: true })] }))

    await screen.findByText('Boss')
    expect(screen.getByRole('button', { name: '发重设密码链接' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '停用' })).not.toBeInTheDocument()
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
