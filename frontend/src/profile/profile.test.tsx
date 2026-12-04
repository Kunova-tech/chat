import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { renderAt } from '../test/render'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'hms@example.com',
  username: 'hms@kunzz',
  displayName: 'HONG MING SOON',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  companyCode: 'kunzz',
  mustChangePassword: false,
  role: 'employee',
  platformAdmin: false,
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  ...patch,
})

/** 假后端：PATCH /api/me 原样返回合并后的用户 */
function backend(current: Me) {
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me' && method === 'PATCH') return { status: 200, body: { ...current, ...JSON.parse(init!.body as string) } }
    if (url === '/api/me') return { status: 200, body: current }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/auth/csrf') return { status: 204 }
    return { status: 404, body: { code: 'unknown' } }
  }
}

describe('profile page', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('name is read-only', async () => {
    renderAt('/profile', backend(me()))

    const name = await screen.findByText('HONG MING SOON')
    expect(name.tagName).not.toBe('INPUT')
    for (const text of ['hms@kunzz', 'Kunzz Holdings Sdn.Bhd', 'hms@example.com']) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '保存名字' })).not.toBeInTheDocument()
    expect(screen.getByText('名字由公司管理员管理')).toBeInTheDocument()
  })

  it('legacy account without username', async () => {
    renderAt('/profile', backend(me({ username: null })))

    expect(await screen.findByText('还没有用户名，请联系管理员')).toBeInTheDocument()
  })

  it('theme still saves', async () => {
    const { fetchMock } = renderAt('/profile', backend(me()))

    const group = await screen.findByRole('group', { name: '深浅色' })
    fireEvent.click(within(group).getByLabelText('深色'))

    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')).toBe(true))
    const call = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')!
    const body = JSON.parse((call[1] as RequestInit).body as string)
    expect(body).toEqual({ theme: 'dark' })
    expect(body).not.toHaveProperty('displayName')
  })
})
