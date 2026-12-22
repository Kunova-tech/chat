import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { renderAt } from '../test/render'

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
})
afterEach(() => vi.unstubAllGlobals())

it('asks for the next page with the time of the last hit, so a deleted message does not end the list', async () => {
  const hit = (id: string, createdAt: string) => ({
    messageId: id, conversationId: 'c1', teamId: null, seq: 1, senderId: 'u2', body: `盘点 ${id}`, fileName: null, createdAt,
  })
  const { fetchMock } = renderAt('/search?q=盘点', (url) => {
    if (url === '/api/me') {
      return { status: 200, body: { id: 'u1', email: 'a@x.example', displayName: 'A', companyName: 'K', role: null, locale: 'zh-CN', theme: 'system', policyAccepted: true, avatarUrl: null } }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url.startsWith('/api/search?')) {
      return url.includes('before=')
        ? { status: 200, body: { results: [hit('m1', '2026-12-01T00:00:00Z')], hasMore: false } }
        : { status: 200, body: { results: [hit('m2', '2026-12-02T03:04:05.678901Z')], hasMore: true } }
    }
    return { status: 200, body: [] }
  })
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('search.more') }))
  await waitFor(() =>
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain(
      `/api/search?q=${encodeURIComponent('盘点')}&before=m2&beforeAt=${encodeURIComponent('2026-12-02T03:04:05.678901Z')}`,
    ),
  )
})
