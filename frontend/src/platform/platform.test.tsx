import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Employee } from '../api/admin'
import type { EmployeeChoice, PlatformCompany } from '../api/platform'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { renderAt } from '../test/render'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'ming@kunzz.example',
  username: 'ming@kunzz',
  displayName: 'Ming',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  companyCode: 'kunzz',
  mustChangePassword: false,
  role: 'superadmin',
  platformAdmin: true,
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

const company = (patch: Partial<PlatformCompany> = {}): PlatformCompany => ({
  id: 'c2',
  code: 'acme',
  name: 'Acme Sdn Bhd',
  employeeCount: 7,
  pendingCount: 3,
  disabled: false,
  ...patch,
})

const superadmin = (patch: Partial<Employee> = {}): Employee => ({
  id: 's1',
  displayName: 'Tan Ah Kow',
  username: 'tak@acme',
  email: 'tak@example.com',
  status: 'active',
  superadmin: true,
  mustChangePassword: true,
  lastSignInAt: null,
  createdAt: '2026-12-01T08:00:00Z',
  avatarUrl: null,
  ...patch,
})

interface Backend {
  me?: Me
  companies?: PlatformCompany[]
  superadmins?: Employee[]
  choices?: EmployeeChoice[]
  create?: { status: number; body: unknown }
}

function backend(opts: Backend = {}) {
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') return { status: 200, body: opts.me ?? me() }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/platform/companies' && method === 'GET') {
      return { status: 200, body: opts.companies ?? [company()] }
    }
    if (url === '/api/platform/companies' && method === 'POST') {
      return (
        opts.create ?? {
          status: 201,
          body: {
            company: company({ id: 'c3', code: 'newco', name: 'New Co', employeeCount: 1, pendingCount: 0 }),
            admin: { userId: 'n1', username: 'tak@newco', mailSent: true },
          },
        }
      )
    }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/(disable|enable)$/) && method === 'POST') return { status: 204 }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/superadmins$/) && method === 'GET') {
      return { status: 200, body: opts.superadmins ?? [superadmin()] }
    }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/employees\?q=/)) return { status: 200, body: opts.choices ?? [] }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/superadmins\/[^/]+$/) && method === 'PUT') return { status: 204 }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/superadmins\/[^/]+$/) && method === 'PATCH') {
      return { status: 200, body: superadmin({ email: 'new@example.com' }) }
    }
    if (url.endsWith('/resend-password') && method === 'POST') return { status: 200, body: { mailSent: true } }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)
const callsTo = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], suffix: string, method?: string) =>
  fetchMock.mock.calls.filter(([url, init]) => {
    const m = (init as RequestInit | undefined)?.method
    return String(url).endsWith(suffix) && (method ? m === method : Boolean(m))
  })

describe('platform console', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('lists companies', async () => {
    renderAt('/platform', backend({ companies: [company(), company({ id: 'c3', code: 'old', name: 'Old Co', disabled: true })] }))

    expect(await screen.findByText('Acme Sdn Bhd')).toBeInTheDocument()
    const row = screen.getByText('Acme Sdn Bhd').closest('tr')!
    expect(within(row).getByText('acme')).toBeInTheDocument()
    expect(within(row).getByText('7')).toBeInTheDocument()
    expect(within(row).getByText('3')).toBeInTheDocument()
    expect(within(row).getByText('使用中')).toBeInTheDocument()
    expect(within(screen.getByText('Old Co').closest('tr')!).getByText('已停用')).toBeInTheDocument()
    // 页面上没有任何进入聊天内容的链接
    expect(screen.queryByRole('link', { name: /Acme/ })).not.toBeInTheDocument()
  })

  it('create company', async () => {
    const { fetchMock } = renderAt('/platform', backend())

    fireEvent.click(await screen.findByRole('button', { name: '建公司' }))
    const dialog = (await screen.findByRole('heading', { name: '建公司', hidden: true })).closest('dialog')!
    const q = within(dialog)

    fireEvent.change(q.getByLabelText('公司 ID', { selector: 'input' }), { target: { value: 'Acme' } })
    expect(q.getByText('公司 ID 要 2 到 20 位，只能用小写字母、数字和 -')).toBeInTheDocument()
    expect(q.getByRole('button', { name: '创建', hidden: true })).toBeDisabled()

    fireEvent.change(q.getByLabelText('公司 ID', { selector: 'input' }), { target: { value: 'newco' } })
    fireEvent.change(q.getByLabelText('公司名字'), { target: { value: 'New Co' } })
    fireEvent.change(q.getByLabelText('超级管理员真名'), { target: { value: 'Tan Ah Kow' } })
    fireEvent.change(q.getByLabelText('超级管理员邮箱'), { target: { value: 'tak@example.com' } })
    fireEvent.click(q.getByRole('button', { name: '创建', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies', 'POST')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/api/platform/companies', 'POST')[0])).toEqual({
      code: 'newco',
      name: 'New Co',
      adminName: 'Tan Ah Kow',
      adminEmail: 'tak@example.com',
      locale: 'zh-CN',
    })
    expect(await screen.findByText('已建好，登录信息发到 tak@example.com')).toBeInTheDocument()
  })

  it('asks for a username when the server cannot suggest one', async () => {
    const { fetchMock } = renderAt('/platform', backend({ create: { status: 400, body: { code: 'username_required' } } }))

    fireEvent.click(await screen.findByRole('button', { name: '建公司' }))
    const dialog = (await screen.findByRole('heading', { name: '建公司', hidden: true })).closest('dialog')!
    const q = within(dialog)
    fireEvent.change(q.getByLabelText('公司 ID', { selector: 'input' }), { target: { value: 'newco' } })
    fireEvent.change(q.getByLabelText('公司名字'), { target: { value: '新公司' } })
    fireEvent.change(q.getByLabelText('超级管理员真名'), { target: { value: '陈小明' } })
    fireEvent.change(q.getByLabelText('超级管理员邮箱'), { target: { value: 'chen@example.com' } })
    fireEvent.click(q.getByRole('button', { name: '创建', hidden: true }))

    const username = await q.findByLabelText('超级管理员用户名')
    expect(q.getByText('@newco')).toBeInTheDocument()
    fireEvent.change(username, { target: { value: 'chen' } })
    fireEvent.click(q.getByRole('button', { name: '创建', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies', 'POST')).toHaveLength(2))
    expect(bodyOf(callsTo(fetchMock, '/api/platform/companies', 'POST')[1]).adminUsername).toBe('chen')
  })

  it('shows the mail failure after creating a company', async () => {
    renderAt(
      '/platform',
      backend({
        create: {
          status: 201,
          body: { company: company({ id: 'c3' }), admin: { userId: 'n1', username: 'tak@newco', mailSent: false } },
        },
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '建公司' }))
    const dialog = (await screen.findByRole('heading', { name: '建公司', hidden: true })).closest('dialog')!
    const q = within(dialog)
    fireEvent.change(q.getByLabelText('公司 ID', { selector: 'input' }), { target: { value: 'newco' } })
    fireEvent.change(q.getByLabelText('公司名字'), { target: { value: 'New Co' } })
    fireEvent.change(q.getByLabelText('超级管理员真名'), { target: { value: 'Tan Ah Kow' } })
    fireEvent.change(q.getByLabelText('超级管理员邮箱'), { target: { value: 'tak@example.com' } })
    fireEvent.click(q.getByRole('button', { name: '创建', hidden: true }))

    expect(await screen.findByText(/邮件没发出去/)).toBeInTheDocument()
  })

  it('disable company asks first', async () => {
    const { fetchMock } = renderAt('/platform', backend())

    fireEvent.click(await screen.findByRole('button', { name: '停用' }))
    expect(callsTo(fetchMock, '/c2/disable')).toHaveLength(0)

    const dialog = (await screen.findByText('停用 Acme Sdn Bhd？')).closest('dialog')!
    expect(within(dialog).getByText(/这家公司所有人马上不能登录/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用', hidden: true }))

    await waitFor(() => expect(callsTo(fetchMock, '/c2/disable')).toHaveLength(1))
  })

  it('enable needs no confirmation and your own company cannot be disabled', async () => {
    const { fetchMock } = renderAt(
      '/platform',
      backend({
        companies: [
          company({ id: 'c1', code: 'kunzz', name: 'Kunzz Holdings' }),
          company({ id: 'c2', disabled: true }),
        ],
      }),
    )

    await screen.findByText('Kunzz Holdings')
    expect(screen.queryByRole('button', { name: '停用' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    await waitFor(() => expect(callsTo(fetchMock, '/c2/enable')).toHaveLength(1))
  })

  it('superadmin list actions', async () => {
    const { fetchMock } = renderAt(
      '/platform',
      backend({ choices: [{ id: 'e9', displayName: 'Chen Chen', username: 'chen@acme' }] }),
    )

    fireEvent.click(await screen.findByRole('button', { name: '超级管理员' }))
    expect(await screen.findByText('Tan Ah Kow')).toBeInTheDocument()
    expect(screen.getByText('tak@example.com')).toBeInTheDocument()

    // 改邮箱
    fireEvent.click(screen.getByRole('button', { name: '改邮箱' }))
    const emailDialog = (await screen.findByText('修改 Tan Ah Kow 的邮箱')).closest('dialog')!
    fireEvent.change(within(emailDialog).getByLabelText('新邮箱'), { target: { value: 'new@example.com' } })
    fireEvent.click(within(emailDialog).getByRole('button', { name: '保存', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/superadmins/s1', 'PATCH')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/superadmins/s1', 'PATCH')[0])).toEqual({ email: 'new@example.com' })
    expect(await screen.findByText(/重发临时密码/, { selector: '.notice *, .notice' })).toBeInTheDocument()

    // 重发要先确认
    fireEvent.click(screen.getByRole('button', { name: '重发临时密码' }))
    expect(callsTo(fetchMock, '/resend-password')).toHaveLength(0)
    const resend = (await screen.findByText('给 Tan Ah Kow 重发临时密码？')).closest('dialog')!
    fireEvent.click(within(resend).getByRole('button', { name: '确认重发', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/s1/resend-password')).toHaveLength(1))
    expect(await screen.findByText(/已重发，登录信息发到/)).toBeInTheDocument()

    // 从员工里指定：搜名字、选人，选了先问一下，确认了才发请求
    fireEvent.click(screen.getByRole('button', { name: '从员工里指定' }))
    const pick = (await screen.findByRole('heading', { name: '从员工里指定', hidden: true })).closest('dialog')!
    fireEvent.change(within(pick).getByLabelText('搜员工'), { target: { value: 'chen' } })
    expect(callsTo(fetchMock, '?q=chen', 'GET')).toHaveLength(0)
    fireEvent.click(await within(pick).findByRole('button', { name: /Chen Chen/, hidden: true }))
    const confirm = (await screen.findByText('把 Chen Chen 设为 Acme Sdn Bhd 的超级管理员？')).closest('dialog')!
    expect(callsTo(fetchMock, '/superadmins/e9', 'PUT')).toHaveLength(0)
    fireEvent.click(within(confirm).getByRole('button', { name: '确认设为超级管理员', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/superadmins/e9', 'PUT')).toHaveLength(1))
    expect(await screen.findByText('已把 Chen Chen 设为超级管理员')).toBeInTheDocument()
  })

  it('only never-signed-in superadmins can have their email changed', async () => {
    renderAt(
      '/platform',
      backend({
        superadmins: [
          superadmin(),
          superadmin({ id: 's2', displayName: 'Signed In', mustChangePassword: true, lastSignInAt: '2026-12-02T08:00:00Z' }),
          superadmin({ id: 's3', displayName: 'Own Password', mustChangePassword: false, lastSignInAt: '2026-12-02T08:00:00Z' }),
        ],
      }),
    )

    fireEvent.click(await screen.findByRole('button', { name: '超级管理员' }))
    await screen.findByText('Own Password')
    const buttons = screen.getAllByRole('button', { name: '改邮箱' })
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveAttribute('aria-describedby', 'superadmin-s1')
  })

  it('refetches the list when an action finds the row out of date', async () => {
    let lists = 0
    const base = backend()
    renderAt('/platform', (url, init) => {
      if (url.endsWith('/superadmins') && (init?.method ?? 'GET') === 'GET') lists += 1
      if (url.endsWith('/resend-password')) return { status: 404, body: { code: 'superadmin_not_found' } }
      return base(url, init)
    })

    fireEvent.click(await screen.findByRole('button', { name: '超级管理员' }))
    fireEvent.click(await screen.findByRole('button', { name: '重发临时密码' }))
    const resend = (await screen.findByText('给 Tan Ah Kow 重发临时密码？')).closest('dialog')!
    const before = lists
    fireEvent.click(within(resend).getByRole('button', { name: '确认重发', hidden: true }))

    expect(await within(resend).findByText('找不到这位超级管理员。刷新后再看。')).toBeInTheDocument()
    await waitFor(() => expect(lists).toBeGreaterThan(before))
  })

  it('sends nothing for an empty search', async () => {
    const { fetchMock } = renderAt('/platform', backend())
    fireEvent.click(await screen.findByRole('button', { name: '超级管理员' }))
    fireEvent.click(await screen.findByRole('button', { name: '从员工里指定' }))
    await screen.findByLabelText('搜员工')
    await new Promise((r) => setTimeout(r, 400))
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/employees'))).toBe(false)
  })

  it('rail shows the platform link only to platform admins', async () => {
    renderAt('/welcome', backend())
    expect(await screen.findByRole('link', { name: '平台' })).toHaveAttribute('href', '/platform')
  })

  it('rail hides the platform link from others', async () => {
    renderAt('/welcome', backend({ me: me({ platformAdmin: false }) }))
    await screen.findByRole('button', { name: '退出登录' })
    expect(screen.queryByRole('link', { name: '平台' })).not.toBeInTheDocument()
  })

  it('sends non-platform-admins away', async () => {
    const { router } = renderAt('/platform', backend({ me: me({ platformAdmin: false }) }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
  })
})
