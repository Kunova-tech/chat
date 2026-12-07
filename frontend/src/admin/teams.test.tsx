import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminTeam } from '../api/teams'
import type { Me, Member } from '../api/types'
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

const it1: AdminTeam = { id: 't1', name: 'IT', memberCount: 2, leaders: [{ id: 'u2', displayName: '王芳' }] }

const member = (userId: string, displayName: string, role: Member['role'] = 'member'): Member => ({
  userId,
  displayName,
  email: `${userId}@kunzz.example`,
  role,
  joinedAt: '2026-12-01T00:00:00Z',
  avatarUrl: null,
})

function backend(who: Me = me()) {
  let teams = [it1]
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') return { status: 200, body: who }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/teams' && method === 'GET') return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/admin/teams') return { status: 200, body: teams }
    if (url === '/api/teams' && method === 'POST') {
      const name = JSON.parse(init!.body as string).name
      teams = [...teams, { id: 't2', name, memberCount: 0, leaders: [] }]
      return { status: 201, body: { id: 't2', name, role: null, memberCount: 0 } }
    }
    if (url === '/api/teams/t1' && method === 'PATCH') return { status: 200, body: { id: 't1', name: 'IT 部', role: null, memberCount: 2 } }
    if (url === '/api/teams/t1' && method === 'DELETE') {
      teams = []
      return { status: 204 }
    }
    if (url === '/api/teams/t1/members' && method === 'GET') {
      return { status: 200, body: [member('u2', '王芳', 'admin'), member('u3', '李娜')] }
    }
    if (url === '/api/teams/t1/members' && method === 'POST') return { status: 200, body: [] }
    if (url.startsWith('/api/teams/t1/members/') && method === 'DELETE') return { status: 204 }
    if (url.startsWith('/api/teams/t1/members/') && method === 'PATCH') return { status: 200, body: member('u3', '李娜', 'admin') }
    if (u.pathname === '/api/users') {
      return { status: 200, body: [{ id: 'u4', displayName: '张伟', email: 'zhang@kunzz.example', avatarUrl: null, active: true }] }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const calls = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], method: string, path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url) === path && ((init as RequestInit | undefined)?.method ?? 'GET') === method)
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

describe('admin teams tab', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('lists every team with member count and leaders', async () => {
    renderAt('/admin?tab=teams', backend())

    expect(await screen.findByRole('tab', { name: '团队', selected: true })).toBeInTheDocument()
    const row = (await screen.findByText('IT')).closest('tr')!
    expect(within(row).getByText('2')).toBeInTheDocument()
    expect(within(row).getByText('王芳')).toBeInTheDocument()
  })

  it('creates a team', async () => {
    const { fetchMock } = renderAt('/admin?tab=teams', backend())

    fireEvent.click(await screen.findByRole('button', { name: '新建团队' }))
    fireEvent.change(await screen.findByLabelText('团队名'), { target: { value: '财务部' } })
    fireEvent.click(screen.getByRole('button', { name: '创建团队', hidden: true }))

    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/teams')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'POST', '/api/teams')[0])).toEqual({ name: '财务部' })
    expect(await screen.findByText('财务部')).toBeInTheDocument()
  })

  it('renames a team', async () => {
    const { fetchMock } = renderAt('/admin?tab=teams', backend())

    const row = (await screen.findByText('IT')).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: '改名' }))
    const field = await screen.findByLabelText('团队名')
    expect(field).toHaveValue('IT')
    fireEvent.change(field, { target: { value: 'IT 部' } })
    fireEvent.click(screen.getByRole('button', { name: '保存', hidden: true }))

    await waitFor(() => expect(calls(fetchMock, 'PATCH', '/api/teams/t1')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'PATCH', '/api/teams/t1')[0])).toEqual({ name: 'IT 部' })
  })

  it('deleting asks to type the team name first', async () => {
    const { fetchMock } = renderAt('/admin?tab=teams', backend())

    const row = (await screen.findByText('IT')).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: '删除' }))
    const confirm = await screen.findByRole('button', { name: '删除团队', hidden: true })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText('输入团队名「IT」确认'), { target: { value: 'it' } })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText('输入团队名「IT」确认'), { target: { value: 'IT' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)

    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/teams/t1')).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText('IT')).not.toBeInTheDocument())
  })

  it('manages members: add, remove, set leader', async () => {
    const { fetchMock } = renderAt('/admin?tab=teams', backend())

    const row = (await screen.findByText('IT')).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: '成员' }))

    fireEvent.click(await screen.findByRole('button', { name: /修改 李娜 的角色/, hidden: true }))
    fireEvent.click(screen.getByRole('option', { name: /^负责人/, hidden: true }))
    await waitFor(() => expect(calls(fetchMock, 'PATCH', '/api/teams/t1/members/u3')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'PATCH', '/api/teams/t1/members/u3')[0])).toEqual({ role: 'admin' })

    const li = screen.getByText('李娜').closest('tr')!
    fireEvent.click(within(li).getByRole('button', { name: '移除', hidden: true }))
    fireEvent.click(await screen.findByRole('button', { name: '移出团队', hidden: true }))
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/teams/t1/members/u3')).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: '添加成员', hidden: true }))
    fireEvent.click(await screen.findByRole('button', { name: /张伟/, hidden: true }))
    fireEvent.click(screen.getByRole('button', { name: '添加 1 人', hidden: true }))
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/teams/t1/members')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'POST', '/api/teams/t1/members')[0])).toEqual({ userIds: ['u4'], role: 'member' })
  })

  it('normal employees cannot open it', async () => {
    const { router } = renderAt('/admin?tab=teams', backend(me({ role: 'employee' })))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    expect(screen.queryByRole('tab', { name: '团队' })).not.toBeInTheDocument()
  })
})
