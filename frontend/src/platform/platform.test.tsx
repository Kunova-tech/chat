import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiosDirectory, AiosPlace, CompanyAdmin, PlatformCompany } from '../api/platform'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'top@kunzz.example',
  displayName: 'Top',
  companyName: 'Kunzz',
  role: 'superadmin',
  platformAdmin: true,
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

const company = (patch: Partial<PlatformCompany> = {}): PlatformCompany => ({
  id: 'c1',
  name: 'Acme',
  employeeCount: 12,
  adminCount: 1,
  createdAt: '2026-12-01T08:00:00Z',
  disabled: false,
  own: false,
  aios: null,
  ...patch,
})

const admin = (patch: Partial<CompanyAdmin> = {}): CompanyAdmin => ({
  id: 'a1',
  displayName: 'Alice',
  email: 'alice@acme.example',
  status: 'active',
  passwordSet: true,
  lastSignInAt: '2026-12-03T08:00:00Z',
  createdAt: '2026-12-01T08:00:00Z',
  platformAdmin: false,
  ...patch,
})

type Reply = { status: number; body?: unknown }

interface Backend {
  me?: Me
  companies?: PlatformCompany[]
  admins?: CompanyAdmin[]
  /** AIOS 的商户；不给就是这台服务器没填 AIOS */
  merchants?: AiosDirectory['merchants']
  /** 改写某个请求的回答（先看这里） */
  reply?: (url: string, method: string, body: unknown) => Reply | undefined
}

/** 假后端 */
function backend(opts: Backend = {}) {
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const custom = opts.reply?.(url, method, body)
    if (custom) return custom
    if (url === '/api/me') return { status: 200, body: opts.me ?? me() }
    if (url === '/api/teams' || url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/platform/aios') {
      return { status: 200, body: { configured: !!opts.merchants, problem: null, merchants: opts.merchants ?? [] } }
    }
    if (url === '/api/platform/companies' && method === 'GET') return { status: 200, body: opts.companies ?? [] }
    if (url === '/api/platform/companies' && method === 'POST') {
      return {
        status: 201,
        body: {
          company: company({ id: 'c9', name: body.name }),
          admin: admin({ id: 'a9', displayName: body.adminName, email: body.adminEmail, passwordSet: false }),
          mailSent: true,
        },
      }
    }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/(disable|enable)$/) && method === 'POST') return { status: 204 }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/admins$/) && method === 'GET') {
      return { status: 200, body: opts.admins ?? [] }
    }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/admins$/) && method === 'POST') {
      return {
        status: 201,
        body: { admin: admin({ id: 'a8', displayName: body.displayName, email: body.email, passwordSet: false }), mailSent: true },
      }
    }
    if (url.endsWith('/send-temp-password') && method === 'POST') return { status: 200, body: { mailSent: true } }
    if (url.match(/^\/api\/platform\/companies\/[^/]+$/) && method === 'DELETE') return { status: 204 }
    if (url.match(/^\/api\/platform\/companies\/[^/]+\/admins\/[^/]+$/) && method === 'DELETE') return { status: 204 }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const callsTo = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], path: string, method = 'POST') =>
  fetchMock.mock.calls.filter(([url, init]) => url === path && (init as RequestInit | undefined)?.method === method)
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

const rowOf = async (name: string) => (await screen.findByRole('link', { name })).closest('tr')!

describe('companies page', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('lists companies with head counts and says what a super admin can see', async () => {
    // 手机上是公司表，点一家进它自己的页面
    stubViewport(true)
    renderAt(
      '/platform',
      backend({
        companies: [
          company({ id: 'k', name: 'Kunzz', employeeCount: 40, adminCount: 2, own: true }),
          company({ id: 'c1', name: 'Acme' }),
          company({ id: 'c2', name: 'Gone Ltd', disabled: true, adminCount: 0 }),
        ],
      }),
    )

    // 旧地址 /platform 进管理后台的「所有公司」分页
    expect(await screen.findByRole('tab', { name: '所有公司' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('超级管理员能看到每家公司的名称、人数、管理员的名字和邮箱，看不到聊天。')).toBeInTheDocument()
    const own = await rowOf('Kunzz')
    expect(within(own).getByText('你所在的公司')).toBeInTheDocument()
    expect(within(own).getByText('40')).toBeInTheDocument()
    // 每家公司是一个链接，进它自己的页面；列表上没有停用、恢复按钮
    expect(within(await rowOf('Acme')).getByRole('link', { name: 'Acme' })).toHaveAttribute('href', '/platform/c/c1')
    expect(screen.queryByRole('button', { name: '停用' })).not.toBeInTheDocument()
    const gone = await rowOf('Gone Ltd')
    expect(within(gone).getByText('已停用')).toBeInTheDocument()
    // 看不到员工名单、聊天
    expect(document.body.textContent).not.toContain('员工名单')
  })

  it('clicking a company opens its page', async () => {
    // 手机上是公司表，点一家进它自己的页面
    stubViewport(true)
    const { router } = renderAt('/platform', backend({ companies: [company()] }))
    fireEvent.click(within(await rowOf('Acme')).getByRole('link', { name: 'Acme' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/platform/c/c1'))
    expect(await screen.findByRole('heading', { name: 'Acme', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '所有公司' })).toHaveAttribute('href', '/admin?tab=companies')
  })

  it('desktop: the company list on the left, the picked company on the right', async () => {
    const { router } = renderAt(
      '/platform',
      backend({
        companies: [
          company({ id: 'k', name: 'Kunzz', employeeCount: 40, adminCount: 2, own: true }),
          company({ id: 'c1', name: 'Acme', employeeCount: 3 }),
          company({ id: 'c2', name: 'Gone Ltd', disabled: true, adminCount: 0 }),
        ],
      }),
    )

    // 在管理后台的「所有公司」分页里：左边名单，右边详情
    const nav = await screen.findByRole('region', { name: '公司' })
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/admin?tab=companies'))
    expect(screen.getByRole('tab', { name: '所有公司' })).toHaveAttribute('aria-selected', 'true')
    const kunzz = await within(nav).findByRole('link', { name: /Kunzz/ })
    expect(kunzz).toHaveTextContent('40 人 · 你所在的公司')
    expect(within(nav).getByRole('link', { name: /Gone Ltd/ })).toHaveTextContent('已停用')
    expect(within(nav).getByText('超级管理员能看到每家公司的名称、人数、管理员的名字和邮箱，看不到聊天。')).toBeInTheDocument()
    expect(document.querySelector('table')).toBeNull()
    // 没选时右边是第一家
    expect(kunzz).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByRole('heading', { name: 'Kunzz', level: 1 })).toBeInTheDocument()

    // 搜索，点一家：地址换了，名单（和搜索）还在，右边换成它
    fireEvent.change(within(nav).getByRole('searchbox', { name: '找公司' }), { target: { value: 'ac' } })
    expect(within(nav).queryByRole('link', { name: /Kunzz/ })).toBeNull()
    fireEvent.click(within(nav).getByRole('link', { name: /Acme/ }))
    await waitFor(() => expect(router.state.location.search).toBe('?tab=companies&company=c1'))
    expect(await screen.findByRole('heading', { name: 'Acme', level: 1 })).toBeInTheDocument()
    expect(within(nav).getByRole('searchbox', { name: '找公司' })).toHaveValue('ac')
    expect(within(nav).getByRole('link', { name: /Acme/ })).toHaveAttribute('aria-current', 'page')
    // 电脑上不用「所有公司」返回
    expect(screen.queryByRole('link', { name: '所有公司' })).toBeNull()
  })

  it('own company page has no disable', async () => {
    renderAt('/platform/c/k', backend({ companies: [company({ id: 'k', name: 'Kunzz', own: true })] }))
    expect(await screen.findByRole('heading', { name: 'Kunzz', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('你所在的公司')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '停用' })).not.toBeInTheDocument()
  })

  it('an unknown company says so', async () => {
    renderAt('/platform/c/nope', backend({ companies: [company()] }))
    expect(await screen.findByRole('heading', { name: '找不到这家公司' })).toBeInTheDocument()
  })

  it('disable asks first, enable is instant', async () => {
    const { fetchMock } = renderAt(
      '/platform/c/c1',
      backend({ companies: [company({ id: 'c1', name: 'Acme' }), company({ id: 'c2', name: 'Gone Ltd', disabled: true })] }),
    )

    fireEvent.click(await screen.findByRole('button', { name: '停用' }))
    expect(callsTo(fetchMock, '/api/platform/companies/c1/disable')).toHaveLength(0)
    const dialog = (await screen.findByText('停用「Acme」？')).closest('dialog')!
    expect(within(dialog).getByText(/所有设备马上退出/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c1/disable')).toHaveLength(1))

  })

  it('only a disabled company can be deleted, after typing its name', async () => {
    const { fetchMock, router } = renderAt(
      '/platform/c/c2',
      backend({ companies: [company({ id: 'c2', name: 'Gone Ltd', disabled: true, employeeCount: 12 })] }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '永久删除' }))
    const dialog = (await screen.findByText('永久删除「Gone Ltd」？')).closest('dialog')!
    expect(within(dialog).getByText(/12 个账号/)).toBeInTheDocument()
    const confirm = within(dialog).getByRole('button', { name: '永久删除', hidden: true })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('输入公司名称确认'), { target: { value: 'Gone' } })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('输入公司名称确认'), { target: { value: ' Gone Ltd ' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c2', 'DELETE')).toHaveLength(1))
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/admin?tab=companies'))
    expect(await screen.findByText('已删除「Gone Ltd」')).toBeInTheDocument()
  })

  it('an active company has no delete', async () => {
    renderAt('/platform/c/c1', backend({ companies: [company()] }))
    await screen.findByRole('button', { name: '停用' })
    expect(screen.queryByRole('button', { name: '永久删除' })).not.toBeInTheDocument()
  })

  it('a disabled company can be enabled from its page', async () => {
    const { fetchMock } = renderAt('/platform/c/c2', backend({ companies: [company({ id: 'c2', name: 'Gone Ltd', disabled: true })] }))
    expect(await screen.findByText('这家公司已停用')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c2/enable')).toHaveLength(1))
  })

  it('a refused disable explains why in the dialog', async () => {
    renderAt(
      '/platform/c/c1',
      backend({
        companies: [company()],
        reply: (url) =>
          url.endsWith('/disable') ? { status: 409, body: { code: 'company_has_platform_admin' } } : undefined,
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '停用' }))
    const dialog = (await screen.findByText('停用「Acme」？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用', hidden: true }))
    expect(await within(dialog).findByText('这家公司里有超级管理员，不能停用也不能删除。')).toBeInTheDocument()
  })

  it('opens a company with its first admin', async () => {
    const { fetchMock } = renderAt('/platform', backend({ companies: [] }))

    expect(await screen.findByText('还没有公司')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '开新公司' }))
    const dialog = (await screen.findByText('开一家新公司')).closest('dialog')!
    const confirm = within(dialog).getByRole('button', { name: '开通', hidden: true })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('公司名称'), { target: { value: '  Acme  ' } })
    fireEvent.change(within(dialog).getByLabelText('显示名称'), { target: { value: 'Alice' } })
    fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'alice@acme.example' } })
    fireEvent.change(within(dialog).getByLabelText('部门'), { target: { value: 'HR' } })
    fireEvent.click(confirm)

    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/api/platform/companies')[0])).toEqual({
      name: 'Acme',
      adminName: 'Alice',
      adminEmail: 'alice@acme.example',
      adminPhone: '',
      adminDepartment: 'HR',
    })
    expect(await screen.findByText('已开通「Acme」，临时密码发到 alice@acme.example')).toBeInTheDocument()
  })

  it('a taken email shows under the email box, a taken name as a notice', async () => {
    let code = 'email_taken'
    renderAt(
      '/platform',
      backend({
        reply: (url, method) =>
          url === '/api/platform/companies' && method === 'POST' ? { status: 409, body: { code } } : undefined,
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '开新公司' }))
    const dialog = (await screen.findByText('开一家新公司')).closest('dialog')!
    fireEvent.change(within(dialog).getByLabelText('公司名称'), { target: { value: 'Acme' } })
    fireEvent.change(within(dialog).getByLabelText('显示名称'), { target: { value: 'Alice' } })
    fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'alice@acme.example' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '开通', hidden: true }))
    expect(await within(dialog).findByText('这个邮箱已经有账号了')).toHaveClass('field-error')

    code = 'company_name_taken'
    fireEvent.click(within(dialog).getByRole('button', { name: '开通', hidden: true }))
    expect(await within(dialog).findByText('已经有叫这个名字的公司了，换个名字。')).toBeInTheDocument()
  })

  it('admins on the company page: list, add an admin and resend a temporary password', async () => {
    const { fetchMock } = renderAt(
      '/platform/c/c1',
      backend({
        companies: [company()],
        admins: [
          admin(),
          admin({ id: 'a2', displayName: 'Bob', email: 'bob@acme.example', passwordSet: false, lastSignInAt: null }),
        ],
      }),
    )

    const panel = await screen.findByRole('region', { name: '「Acme」的管理员' })
    expect(await within(panel).findByText('alice@acme.example')).toBeInTheDocument()
    // 人少时没有搜索框
    expect(within(panel).queryByRole('searchbox')).not.toBeInTheDocument()
    expect(within(panel).getByText('还没改临时密码')).toBeInTheDocument()
    // 只有还在用临时密码的能重发，收在那一行的「⋯」里：Alice 换过密码，她的菜单里没有
    fireEvent.click(within(panel).getByRole('button', { name: 'Alice 的更多操作' }))
    expect(screen.queryByRole('menuitem', { name: '重发临时密码' })).not.toBeInTheDocument()
    fireEvent.keyDown(await screen.findByRole('menu'), { key: 'Escape' })
    fireEvent.click(within(panel).getByRole('button', { name: 'Bob 的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '重发临时密码' }))
    const ask = (await screen.findByText('给 Bob 重发临时密码？')).closest('dialog')!
    fireEvent.click(within(ask).getByRole('button', { name: '确认发送', hidden: true }))
    await waitFor(() =>
      expect(callsTo(fetchMock, '/api/platform/companies/c1/admins/a2/send-temp-password')).toHaveLength(1),
    )
    expect(await screen.findByText('已发到 bob@acme.example')).toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', { name: '添加管理员' }))
    const add = (await screen.findByText('给「Acme」添加管理员')).closest('dialog')!
    fireEvent.change(within(add).getByLabelText('显示名称'), { target: { value: 'Carol' } })
    fireEvent.change(within(add).getByLabelText('邮箱'), { target: { value: 'carol@acme.example' } })
    fireEvent.change(within(add).getByLabelText('电话'), { target: { value: '+60 12' } })
    fireEvent.click(within(add).getByRole('button', { name: '添加', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c1/admins')).toHaveLength(1))
    expect(bodyOf(callsTo(fetchMock, '/api/platform/companies/c1/admins')[0])).toEqual({
      displayName: 'Carol',
      email: 'carol@acme.example',
      phone: '+60 12',
      department: '',
    })
    expect(await screen.findByText('已添加 Carol，临时密码发到 carol@acme.example')).toBeInTheDocument()
  })

  it('many admins get a search box', async () => {
    const many = Array.from({ length: 8 }, (_, i) => admin({ id: `a${i}`, displayName: `Admin ${i}`, email: `a${i}@acme.example` }))
    renderAt('/platform/c/c1', backend({ companies: [company()], admins: [...many, admin({ id: 'z', displayName: 'Zoe', email: 'zoe@acme.example' })] }))
    const panel = await screen.findByRole('region', { name: '「Acme」的管理员' })
    const search = await within(panel).findByRole('searchbox', { name: '按名字或邮箱找管理员' })
    fireEvent.change(search, { target: { value: 'zoe' } })
    expect(within(panel).getByText('zoe@acme.example')).toBeInTheDocument()
    expect(within(panel).queryByText('a1@acme.example')).not.toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'nobody' } })
    expect(within(panel).getByText('没有找到')).toBeInTheDocument()
  })

  it('removes an admin after asking, but not a super admin or the last one', async () => {
    const { fetchMock } = renderAt(
      '/platform/c/c1',
      backend({
        companies: [company()],
        admins: [admin(), admin({ id: 'a2', displayName: 'Bob', email: 'bob@acme.example' }), admin({ id: 'a3', displayName: 'Sam', email: 'sam@acme.example', platformAdmin: true })],
      }),
    )
    const panel = await screen.findByRole('region', { name: '「Acme」的管理员' })
    await within(panel).findByText('bob@acme.example')
    // 超级管理员那一行没有「⋯」
    expect(within(panel).queryByRole('button', { name: 'Sam 的更多操作' })).not.toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', { name: 'Bob 的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '取消管理员' }))
    const ask = (await screen.findByText('取消 Bob 的管理员？')).closest('dialog')!
    expect(within(ask).getByText(/变回「Acme」的普通员工/)).toBeInTheDocument()
    fireEvent.click(within(ask).getByRole('button', { name: '取消管理员', hidden: true }))
    await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c1/admins/a2', 'DELETE')).toHaveLength(1))
    expect(await screen.findByText('Bob 已经不是管理员了')).toBeInTheDocument()
  })

  it('the only admin has no remove', async () => {
    renderAt('/platform/c/c1', backend({ companies: [company()], admins: [admin()] }))
    const panel = await screen.findByRole('region', { name: '「Acme」的管理员' })
    await within(panel).findByText('alice@acme.example')
    expect(within(panel).queryByRole('button', { name: 'Alice 的更多操作' })).not.toBeInTheDocument()
  })

  it('a disabled company takes no new admins', async () => {
    renderAt('/platform/c/c1', backend({ companies: [company({ disabled: true })], admins: [admin()] }))
    const panel = await screen.findByRole('region', { name: '「Acme」的管理员' })
    await within(panel).findByText('alice@acme.example')
    expect(within(panel).queryByRole('button', { name: '添加管理员' })).not.toBeInTheDocument()
  })

  describe('companies from AIOS', () => {
    const place = (id: string, name: string, patch: Partial<AiosPlace> = {}): AiosPlace => ({
      id,
      type: 'group',
      name,
      companies: [],
      departmentCount: 3,
      companyId: null,
      ...patch,
    })
    const link = (patch: Partial<NonNullable<PlatformCompany['aios']>> = {}): NonNullable<PlatformCompany['aios']> => ({
      entityId: 'g1',
      entityType: 'group',
      entityName: 'Morning Group',
      merchantId: 'm1',
      merchantName: 'Morning',
      departmentCount: 3,
      lastOkAt: new Date().toISOString(),
      problem: null,
      problemSeen: false,
      ...patch,
    })
    const merchants: AiosDirectory['merchants'] = [
      { id: 'm2', name: 'Northbay', status: 'active', entities: [place('c5', 'Northbay Bakery', { type: 'company', departmentCount: 0 })] },
      {
        id: 'm1',
        name: 'Morning',
        status: 'active',
        entities: [place('g1', 'Morning Group', { companyId: 'c1' }), place('g2', 'Morning Foods', { companies: ['Lakeside', 'Airport'] })],
      },
      { id: 'm3', name: 'Hilltop', status: 'pending', entities: [place('g3', 'Hilltop Group', { departmentCount: 0 })] },
      { id: 'm4', name: 'Oldtown', status: 'disabled', entities: [place('g4', 'Oldtown Group')] },
    ]

    it('groups them by merchant and opens chat for one that has none', async () => {
      const { fetchMock } = renderAt(
        '/platform',
        backend({ merchants, companies: [company({ id: 'c1', name: 'Morning', own: true, aios: link() }), company({ id: 'c2', name: 'Older' })] }),
      )
      const nav = await screen.findByRole('region', { name: '公司' })
      const northbay = await within(nav).findByRole('region', { name: 'Northbay' })
      // 自己的商户在最前，还没连 AIOS 的在最后；停用的商户没开过的不列
      expect(within(nav).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
        'Morning', 'Northbay', 'Hilltop', '还没连 AIOS',
      ])
      // 公司都来自 AIOS：没有「开新公司」；老板还没激活的开不了
      expect(within(nav).queryByRole('button', { name: '开新公司' })).toBeNull()
      const hilltop = within(nav).getByRole('region', { name: 'Hilltop' })
      expect(within(hilltop).getByText('还没激活')).toBeInTheDocument()
      expect(within(hilltop).queryByRole('button')).toBeNull()
      expect(within(northbay).getByRole('button', { name: '给「Northbay Bakery」开通 chat' })).toBeInTheDocument()

      fireEvent.click(within(nav).getByRole('button', { name: '给「Morning Foods」开通 chat' }))
      const dialog = (await screen.findByText('给「Morning Foods」开通 chat')).closest('dialog')!
      expect(within(dialog).getByText('Lakeside、Airport')).toBeInTheDocument()
      expect(within(dialog).getByText('AIOS 的 3 个部门会自己进来')).toBeInTheDocument()
      expect(within(dialog).getByLabelText('公司名称')).toHaveValue('Morning Foods')
      expect(within(dialog).queryByLabelText('部门')).toBeNull()
      fireEvent.change(within(dialog).getByLabelText('显示名称'), { target: { value: 'May' } })
      fireEvent.change(within(dialog).getByLabelText('邮箱'), { target: { value: 'may@morning.example' } })
      fireEvent.click(within(dialog).getByRole('button', { name: '开通', hidden: true }))
      await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies')).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, '/api/platform/companies')[0])).toMatchObject({
        name: 'Morning Foods',
        adminEmail: 'may@morning.example',
        aiosEntityId: 'g2',
      })

      // 搜商户的名字，它下面的都留着
      fireEvent.change(within(nav).getByRole('searchbox', { name: '找公司' }), { target: { value: 'northb' } })
      expect(within(nav).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Northbay'])
    })

    it('asks what to do when the merchant is disabled in AIOS, and never does it by itself', async () => {
      const { fetchMock } = renderAt(
        '/admin?tab=companies&company=c1',
        backend({
          merchants,
          companies: [company({ aios: link({ problem: 'merchant_disabled' }) })],
          reply: (url) => (url.endsWith('/aios/keep') ? { status: 204 } : undefined),
        }),
      )
      const card = await screen.findByRole('status', { name: '这个商户在 AIOS 停用了' })
      expect(screen.getByText(/^这个商户在 AIOS 停用了，部门先不动。先用着 .+ 的名单$/)).toBeInTheDocument()
      expect(screen.getAllByRole('img', { name: /等你决定/ }).length).toBeGreaterThan(0)
      fireEvent.click(within(card).getByRole('button', { name: '停用这家公司' }))
      expect(await screen.findByText('停用「Acme」？')).toBeInTheDocument()
      expect(callsTo(fetchMock, '/api/platform/companies/c1/disable')).toHaveLength(0)
      fireEvent.click(within(card).getByRole('button', { name: '先留着', hidden: true }))
      await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c1/aios/keep')).toHaveLength(1))
    })

    it('connects a company that was opened before, and can disconnect one', async () => {
      const { fetchMock } = renderAt(
        '/admin?tab=companies&company=c2',
        backend({
          // 没走过激活、但部门早就建好了的（AIOS 最早的那个商户）也能连
          merchants: [...merchants, { id: 'm5', name: 'Oldest', status: 'pending', entities: [place('g5', 'First Group')] }],
          companies: [company({ id: 'c1', name: 'Morning', aios: link() }), company({ id: 'c2', name: 'Older' })],
          reply: (url, method) =>
            url.endsWith('/aios') && url.includes('/companies/') ? (method === 'PUT' ? { status: 200, body: company() } : { status: 204 }) : undefined,
        }),
      )
      fireEvent.click(await screen.findByRole('button', { name: '连上 AIOS' }))
      const dialog = (await screen.findByText('「Older」跟着 AIOS 的哪一家？')).closest('dialog')!
      fireEvent.click(within(dialog).getByRole('button', { name: /^选一个集团或公司/, hidden: true }))
      // 开过的、没激活的、停用的都选不到
      const names = (await screen.findAllByRole('option', { hidden: true })).map((o) => o.textContent)
      expect(names).toHaveLength(4)
      expect(names.join()).toContain('First Group')
      expect(names.join()).not.toMatch(/Morning Group|Hilltop|Oldtown/)
      fireEvent.click(screen.getByRole('option', { name: /Northbay Bakery/, hidden: true }))
      fireEvent.click(within(dialog).getByRole('button', { name: '连上 AIOS', hidden: true }))
      await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c2/aios', 'PUT')).toHaveLength(1))
      expect(bodyOf(callsTo(fetchMock, '/api/platform/companies/c2/aios', 'PUT')[0])).toEqual({ entityId: 'c5' })

      fireEvent.click(within(await screen.findByRole('region', { name: '公司' })).getByRole('link', { name: /Morning/ }))
      expect(await screen.findByText('Morning › Morning Group')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: '断开' }))
      const ask = (await screen.findByText('「Morning」不再跟着 AIOS？')).closest('dialog')!
      fireEvent.click(within(ask).getByRole('button', { name: '断开', hidden: true }))
      await waitFor(() => expect(callsTo(fetchMock, '/api/platform/companies/c1/aios', 'DELETE')).toHaveLength(1))
    })

    it('keeps opened companies usable on a phone when AIOS cannot be reached', async () => {
      stubViewport(true)
      renderAt(
        '/platform',
        backend({
          companies: [company({ aios: link({ problem: 'unreachable' }) })],
          reply: (url) => (url === '/api/platform/aios' ? { status: 200, body: { configured: true, problem: 'unreachable', merchants: [] } } : undefined),
        }),
      )
      expect(await screen.findByText(/看不到还能开通哪些/)).toHaveTextContent('连不上 AIOS')
      expect(screen.getByRole('link', { name: /Acme/ })).toHaveAttribute('href', '/platform/c/c1')
    })
  })

  it('sends everyone else away', async () => {
    const { router, fetchMock } = renderAt('/platform', backend({ me: me({ platformAdmin: false }) }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    expect(callsTo(fetchMock, '/api/platform/companies', 'GET')).toHaveLength(0)
  })

  it('an old server without the flag counts as not a super admin', async () => {
    const old = me()
    delete old.platformAdmin
    const { router } = renderAt('/platform', backend({ me: old }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })
})
