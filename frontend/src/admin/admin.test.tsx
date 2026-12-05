import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import type { Application, Employee } from '../api/admin'
import i18n from '../i18n'
import { renderAt } from '../test/render'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'boss@kunzz.example',
  username: 'boss@kunzz',
  displayName: 'Boss',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  companyCode: 'kunzz',
  mustChangePassword: false,
  role: 'superadmin',
  platformAdmin: false,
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
  suggestedUsername: 'hms',
  ...patch,
})

const employee = (patch: Partial<Employee> = {}): Employee => ({
  id: 'u2',
  displayName: 'Chen Chen',
  username: 'chen@kunzz',
  email: 'chen@example.com',
  status: 'active',
  superadmin: false,
  mustChangePassword: false,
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
  check?: { valid: boolean; available: boolean }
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
    if (url.startsWith('/api/admin/usernames/check')) return { status: 200, body: opts.check ?? { valid: true, available: true } }
    const approve = url.match(/^\/api\/admin\/applications\/([^/]+)\/approve$/)
    if (approve && method === 'POST') {
      applications = applications.filter((a) => a.id !== approve[1])
      return opts.approve ?? { status: 200, body: { userId: 'n1', username: 'hms@kunzz', mailSent: true } }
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
const callsTo = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], suffix: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith(suffix) && (init as RequestInit | undefined)?.method)

describe('admin console', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('approve uses the suggested username', async () => {
    const { fetchMock } = renderAt('/admin', backend({ applications: [application()] }))

    const input = await screen.findByLabelText('HONG MING SOON 的用户名')
    expect(input).toHaveValue('hms')
    expect(screen.getByText('@kunzz')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '批准' }))

    await waitFor(() => expect(callsTo(fetchMock, '/a1/approve')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/a1/approve')[0])).toEqual({ username: 'hms' })
    expect(await screen.findByText(/已批准，登录信息发到 hms@example\.com/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByLabelText('HONG MING SOON 的用户名')).not.toBeInTheDocument())
    expect(screen.getByText('没有等审核的申请')).toBeInTheDocument()
  })

  it('username check shows taken', async () => {
    renderAt('/admin', backend({ applications: [application()], check: { valid: true, available: false } }))

    const input = await screen.findByLabelText('HONG MING SOON 的用户名')
    fireEvent.change(input, { target: { value: 'abc' } })

    expect(await screen.findByText('已被占用')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批准' })).toBeDisabled()
  })

  it('chinese name needs a username', async () => {
    renderAt('/admin', backend({ applications: [application({ displayName: '陈小明', suggestedUsername: null })] }))

    const input = await screen.findByLabelText('陈小明 的用户名')
    expect(input).toHaveValue('')
    expect(screen.getByText('没有英文字母，请手动填写')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批准' })).toBeDisabled()
  })

  it('mail failure is shown', async () => {
    renderAt(
      '/admin',
      backend({
        applications: [application()],
        approve: { status: 200, body: { userId: 'n1', username: 'hms@kunzz', mailSent: false } },
      }),
    )

    fireEvent.click(await screen.findByRole('button', { name: '批准' }))

    expect(await screen.findByText('邮件没发出去，稍后在员工列表里点重发')).toBeInTheDocument()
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
          employee({ id: 'u3', displayName: 'Temp Pass', mustChangePassword: true }),
          employee({ id: 'u4', displayName: 'Regular' }),
        ],
      }),
    )

    expect(await screen.findByText('还没登录过')).toBeInTheDocument()
    expect(screen.getByText('还没改密码')).toBeInTheDocument()
    expect(screen.getByText(/^最后登录 /)).toBeInTheDocument()
  })

  it('disable asks first and the own row has no disable', async () => {
    const { fetchMock } = renderAt(
      '/admin?tab=employees',
      backend({
        employees: [
          employee({ id: 'u1', displayName: 'Boss', username: 'boss@kunzz', superadmin: true }),
          employee({ id: 'u2', displayName: 'Chen Chen' }),
        ],
      }),
    )

    await screen.findByText('Chen Chen')
    expect(screen.getAllByRole('button', { name: '停用' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '取消超级管理员' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '停用' }))
    expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(0)

    const dialog = (await screen.findByText('停用 Chen Chen？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/disable')).toHaveLength(1))
  })

  it('superadmin removes a photo', async () => {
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

  it('rail shows admin only to superadmins', async () => {
    const first = renderAt('/welcome', backend({ me: me({ role: 'employee' }) }))
    await screen.findByRole('button', { name: '退出登录' })
    expect(screen.queryByRole('link', { name: '管理后台' })).not.toBeInTheDocument()
    expect(first.fetchMock).toBeDefined()
  })

  it('rail shows admin to superadmins', async () => {
    renderAt('/welcome', backend())
    expect(await screen.findByRole('link', { name: '管理后台' })).toHaveAttribute('href', '/admin')
  })

  it('falls back to applications for an unknown tab', async () => {
    renderAt('/admin?tab=nope', backend({ applications: [application()] }))
    expect(await screen.findByLabelText('HONG MING SOON 的用户名')).toBeInTheDocument()
  })

  it('explains why approve is disabled when the username is cleared', async () => {
    renderAt('/admin', backend({ applications: [application()] }))

    const input = await screen.findByLabelText('HONG MING SOON 的用户名')
    fireEvent.change(input, { target: { value: '' } })

    expect(await screen.findByText('先填用户名才能批准')).toHaveClass('field-error')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: '批准' })).toBeDisabled()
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

  it('make superadmin asks first', async () => {
    const base = backend({ employees: [employee()] })
    const { fetchMock } = renderAt('/admin?tab=employees', (url, init) => {
      if (url.endsWith('/u2/superadmin') && init?.method === 'PUT') return { status: 204 }
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '设为超级管理员' }))
    expect(callsTo(fetchMock, '/u2/superadmin')).toHaveLength(0)

    const dialog = (await screen.findByText('把 Chen Chen 设为超级管理员？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认设为超级管理员', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/u2/superadmin')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/u2/superadmin')[0])).toEqual({ superadmin: true })
  })

  it('add username states the rule and sends nothing while it is invalid', async () => {
    const base = backend({ employees: [employee({ username: null })] })
    const { fetchMock } = renderAt('/admin?tab=employees', base)

    fireEvent.click(await screen.findByRole('button', { name: '补用户名' }))
    const dialog = (await screen.findByText('给 Chen Chen 补用户名')).closest('dialog')!
    const save = within(dialog).getByRole('button', { name: '保存', hidden: true })
    expect(within(dialog).getByText('用户名要 2 到 20 位，只能用小写字母和数字')).toHaveClass('field-hint')

    fireEvent.change(within(dialog).getByLabelText('用户名'), { target: { value: 'chen.w' } })

    expect(within(dialog).getByText('用户名要 2 到 20 位，只能用小写字母和数字')).toHaveClass('field-error')
    expect(save).toBeDisabled()
    fireEvent.click(save)
    expect(callsTo(fetchMock, '/u2/username')).toHaveLength(0)
  })

  it('adding your own username refreshes your profile', async () => {
    let current = me({ username: null })
    let meCalls = 0
    const base = backend({ employees: [employee({ id: 'u1', displayName: 'Boss', username: null, superadmin: true })] })
    renderAt('/admin?tab=employees', (url, init) => {
      if (url === '/api/me') {
        meCalls += 1
        return { status: 200, body: current }
      }
      if (url.endsWith('/u1/username') && init?.method === 'PUT') {
        current = me({ username: 'boss@kunzz' })
        return { status: 200, body: { username: 'boss@kunzz', mailSent: true } }
      }
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '补用户名' }))
    const dialog = (await screen.findByText('给 Boss 补用户名')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('用户名'), { target: { value: 'boss' } })
    const before = meCalls
    fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))

    expect(await screen.findByText('已补上用户名 boss@kunzz')).toBeInTheDocument()
    await waitFor(() => expect(meCalls).toBeGreaterThan(before))
  })

  it('sends non-superadmins away', async () => {
    const { router } = renderAt('/admin', backend({ me: me({ role: 'employee' }) }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
  })
})
