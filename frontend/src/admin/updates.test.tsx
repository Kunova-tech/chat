import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityItem } from '../api/activity'
import type { Release, ReleaseBoard, ReleaseItem } from '../api/releases'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { nextVersion } from './releaseVersion'

// 更新内容：超级管理员写、存草稿、发布；大家在「动态」里点开看

const item = (patch: Partial<ReleaseItem>): ReleaseItem => ({ tag: 'fixed', title: '小修', detail: null, titleEn: null, detailEn: null, ...patch })
const old: Release = { id: 'r1', version: '1.1.1', publishedAt: '2026-12-28T02:00:00Z', items: [item({ title: '看视频能快进', titleEn: 'Skip through videos', detail: '按左右键' })] }

function backend(opts: { platformAdmin?: boolean; board?: ReleaseBoard; conflict?: boolean; locale?: string } = {}) {
  let board = opts.board ?? { draft: null, published: [old] }
  const sent: { method: string; url: string; body: { items: ReleaseItem[]; version?: string; big: boolean } }[] = []
  const activity: ActivityItem = {
    id: 'a1', kind: 'release', createdAt: new Date().toISOString(), read: false, actor: null, conversation: null, message: null,
    emoji: null, event: null, team: null,
    release: { id: 'r1', version: '1.1.1', title: '看视频能快进', titleEn: 'Skip through videos', count: 3 },
  }
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') {
      return { status: 200, body: { id: 'u1', email: 'a@x', displayName: 'Ana', companyName: 'K', role: 'employee', platformAdmin: opts.platformAdmin ?? true, locale: opts.locale ?? 'zh-CN', theme: 'system', policyAccepted: true, avatarUrl: null } }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/teams' || url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/releases') return { status: 200, body: board.published }
    if (url === '/api/activity/unread-count') return { status: 200, body: { count: 1 } }
    if (url.startsWith('/api/activity?')) return { status: 200, body: { items: [activity], nextCursor: null } }
    if (/^\/api\/activity\/a1\/read$/.test(url)) return { status: 204 }
    if (url.startsWith('/api/platform/releases')) {
      if (method === 'GET') return { status: 200, body: board }
      const body = JSON.parse(String(init?.body))
      sent.push({ method, url, body })
      if (method === 'POST') {
        if (opts.conflict) return { status: 409, body: { code: 'release_version_changed' } }
        const done = { id: 'r2', version: body.version, publishedAt: '2026-12-29T02:00:00Z', items: body.items }
        board = { draft: null, published: [done, ...board.published] }
        return { status: 201, body: done }
      }
      if (url.endsWith('/draft')) {
        board = { ...board, draft: { items: body.items, big: body.big, updatedAt: '2026-12-29T02:00:00Z' } }
        return { status: 200, body: board }
      }
      return { status: 200, body: { ...old, items: body.items } }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { handler, sent }
}

const type = (name: string, value: string, at = 0) => fireEvent.change(screen.getAllByRole('textbox', { name })[at], { target: { value } })
const heading = (name: string) => screen.getByRole('heading', { level: 2, name })

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  stubViewport(false)
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('next version', () => {
  it('goes up by the biggest change', () => {
    expect(nextVersion(undefined, ['new'], true).version).toBe('1.0.0')
    expect(nextVersion('1.1.9', ['fixed', 'better'], false).version).toBe('1.1.10')
    expect(nextVersion('1.1.9', ['fixed', 'new'], false).version).toBe('1.2.0')
    expect(nextVersion('1.1.9', ['new'], true).version).toBe('2.0.0')
  })
})

describe('writing updates', () => {
  it('works out the version while writing and publishes after asking', async () => {
    const { handler, sent } = backend()
    renderAt('/admin?tab=updates', handler)
    await screen.findByRole('button', { name: '发布' })
    expect(screen.getByRole('button', { name: '发布' })).toBeDisabled()

    type('标题', '话题箭头更大')
    expect(heading('1.2.0')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '修复' }))
    expect(heading('1.1.2')).toBeInTheDocument()
    // 右边马上看到
    expect(within(screen.getByRole('region', { name: '同事会看到' })).getByText('话题箭头更大')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '发布' }))
    expect(sent).toHaveLength(0)
    fireEvent.click(within(await screen.findByRole('dialog', { name: '发布 1.1.2？' })).getByRole('button', { name: '发布' }))

    expect(await screen.findByText('1.1.2 发布了，大家会收到通知，「动态」里也多一条。')).toBeInTheDocument()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: 'POST', body: { version: '1.1.2', big: false, items: [{ tag: 'fixed', title: '话题箭头更大' }] } })
  })

  it('keeps what was typed when publishing fails', async () => {
    const { handler } = backend({ conflict: true })
    renderAt('/admin?tab=updates', handler)
    await screen.findByRole('button', { name: '发布' })
    type('标题', '写好的')
    fireEvent.click(screen.getByRole('button', { name: '发布' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '发布' }))
    expect(await screen.findByText(/刚刚有人发布了一版/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '标题' })).toHaveValue('写好的')
  })

  it('saves an unsaved draft when leaving the page', async () => {
    const { handler, sent } = backend()
    const { router } = renderAt('/admin?tab=updates', handler)
    await screen.findByRole('button', { name: '发布' })
    type('标题', '写到一半')
    await router.navigate('/calendar')
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ method: 'PUT', url: '/api/platform/releases/draft', body: { items: [{ title: '写到一半' }] } })
  })

  it('edits a published one without changing its version', async () => {
    const { handler, sent } = backend()
    renderAt('/admin?tab=updates', handler)
    fireEvent.click(await screen.findByRole('button', { name: /^1\.1\.1/ }))
    fireEvent.click(screen.getByRole('button', { name: '新增' }))
    expect(heading('1.1.1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await screen.findByText(/改好了/)
    expect(sent[0]).toMatchObject({ method: 'PUT', url: '/api/platform/releases/r1' })
  })
})

describe('reading updates', () => {
  it('opens from the activity list', async () => {
    renderAt('/activity', backend({ platformAdmin: false }).handler)
    const link = await screen.findByRole('link', { name: /Chat 更新到 1\.1\.1/ })
    expect(link).toHaveTextContent('看视频能快进，还有 2 项')
    fireEvent.click(link)
    expect(await screen.findByRole('heading', { level: 1, name: '更新内容' })).toBeInTheDocument()
    expect(await screen.findByText('按左右键')).toBeInTheDocument()
  })

  it('shows English when it was written', async () => {
    await i18n.changeLanguage('en')
    renderAt('/activity/updates', backend({ platformAdmin: false, locale: 'en' }).handler)
    expect(await screen.findByText('Skip through videos')).toBeInTheDocument()
    // 英文说明没写：不把中文说明混进来
    expect(screen.queryByText('按左右键')).toBeNull()
  })
})
