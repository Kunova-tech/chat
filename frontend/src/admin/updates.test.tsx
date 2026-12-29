import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Release, ReleaseBoard, ReleaseContent } from '../api/releases'
import i18n from '../i18n'
import { cleanHtml, plainText } from '../releases/richText'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { nextVersion } from './releaseVersion'

// 更新内容：超级管理员写、存草稿、发布、删除；大家点竖栏下面的铃铛看

const text = (patch: Partial<ReleaseContent>): ReleaseContent => ({
  title: null, section: null, body: null, closing: null, titleEn: null, sectionEn: null, bodyEn: null, closingEn: null, ...patch,
})
const second: Release = {
  id: 'r2', version: '1.1.0', publishedAt: '2026-12-28T02:00:00Z', read: false, publisher: 'Ana',
  content: text({ title: '看视频能快进', body: '<p>按左右键</p>', titleEn: 'Skip through videos', bodyEn: '<p>Use the arrow keys</p>' }),
}
const first: Release = {
  id: 'r1', version: '1.0.0', publishedAt: '2026-12-27T02:00:00Z', read: false, publisher: 'Ana',
  content: text({ title: '第一版', body: '<p>什么都有</p>', closing: '谢谢大家' }),
}

function backend(opts: { platformAdmin?: boolean; board?: ReleaseBoard; conflict?: boolean; locale?: string } = {}) {
  let board = opts.board ?? { draft: null, published: [second, first] }
  const sent: { method: string; url: string; body?: { content: ReleaseContent; version?: string; level: string } }[] = []
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') {
      return { status: 200, body: { id: 'u1', email: 'a@x', displayName: 'Ana', companyName: 'K', role: 'employee', platformAdmin: opts.platformAdmin ?? true, locale: opts.locale ?? 'zh-CN', theme: 'system', policyAccepted: true, avatarUrl: null } }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/teams' || url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/releases') return { status: 200, body: board.published }
    if (url.startsWith('/api/releases/')) {
      sent.push({ method, url })
      board = { ...board, published: board.published.map((r) => (url.includes(r.id) || url.endsWith('read-all') ? { ...r, read: true } : r)) }
      return { status: 204 }
    }
    if (url.startsWith('/api/platform/releases')) {
      if (method === 'GET') return { status: 200, body: board }
      if (method === 'DELETE') {
        sent.push({ method, url })
        board = { ...board, published: board.published.filter((r) => !url.endsWith(r.id)) }
        return { status: 204 }
      }
      const body = JSON.parse(String(init?.body))
      sent.push({ method, url, body })
      if (method === 'POST') {
        if (opts.conflict) return { status: 409, body: { code: 'release_version_changed' } }
        const done = { ...second, id: 'r3', version: body.version, content: body.content }
        board = { draft: null, published: [done, ...board.published] }
        return { status: 201, body: done }
      }
      if (url.endsWith('/draft')) {
        board = { ...board, draft: { content: body.content, level: body.level, updatedAt: '2026-12-29T02:00:00Z' } }
        return { status: 200, body: board }
      }
      return { status: 200, body: { ...second, content: body.content } }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { handler, sent }
}

const type = (name: RegExp, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } })
/** jsdom 里没有真的编辑：直接放内容，再当作打了字 */
const write = (html: string) => {
  const box = screen.getByRole('textbox', { name: '正文' })
  box.innerHTML = html
  fireEvent.input(box)
}
const openNew = async () => fireEvent.click(await screen.findByRole('button', { name: '新增更新' }))
const card = (name: string) => screen.findByRole('article', { name })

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
  it('goes up by the chosen level', () => {
    expect(nextVersion(undefined, 'big')).toBe('1.0.0')
    expect(nextVersion('1.1.9', 'fix')).toBe('1.1.10')
    expect(nextVersion('1.1.9', 'feature')).toBe('1.2.0')
    expect(nextVersion('1.1.9', 'big')).toBe('2.0.0')
  })
})

describe('the text format', () => {
  it('keeps only the known formats', () => {
    expect(cleanHtml('<div style="color:red" onclick="x()"><strong>粗</strong><span>字</span></div>')).toBe('<p><b>粗</b>字</p>')
    expect(cleanHtml('a<script>alert(1)</script><img src=x onerror=alert(1)><style>b{}</style>&lt;b&gt;')).toBe('a&lt;b&gt;')
    expect(cleanHtml('<a href="javascript:alert(1)">坏</a><a href="https://x.y/?a=1&amp;b=2" target="z">好</a>'))
      .toBe('坏<a href="https://x.y/?a=1&amp;b=2">好</a>')
    expect(cleanHtml('<p><br></p><ul><li>一</li><li><br></li></ul><p><br></p>')).toBe('<ul><li>一</li></ul>')
    expect(plainText('<ul><li><br></li></ul>')).toBe('')
  })
})

describe('writing updates', () => {
  it('previews while writing and publishes after asking', async () => {
    const { handler, sent } = backend()
    renderAt('/admin?tab=updates', handler)
    await openNew()
    expect(screen.getByRole('button', { name: '发布' })).toBeDisabled()
    expect(screen.getByText('还没写标题')).toBeInTheDocument()

    type(/^标题/, '话题箭头更大')
    write('<div>箭头<strong>更大</strong>了</div>')
    expect(screen.getByTestId('release-version')).toHaveTextContent('1.2.0')
    fireEvent.click(screen.getByRole('button', { name: '小修复' }))
    expect(screen.getByTestId('release-version')).toHaveTextContent('1.1.1')
    // 右边马上看到，没写的小标题、结束语用默认的
    const preview = within(screen.getByRole('region', { name: '通知预览' }))
    expect(preview.getByText('话题箭头更大')).toBeInTheDocument()
    expect(preview.getByText('更大').tagName).toBe('B')
    expect(preview.getByText('✨ 本次更新包括 ✨')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '发布' }))
    expect(sent).toHaveLength(0)
    fireEvent.click(within(await screen.findByRole('dialog', { name: '发布 1.1.1？' })).getByRole('button', { name: '发布' }))

    expect(await screen.findByText('1.1.1 发布了，大家会收到通知，铃铛里也多一条。')).toBeInTheDocument()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      method: 'POST',
      body: { version: '1.1.1', level: 'fix', content: { title: '话题箭头更大', body: '<p>箭头<b>更大</b>了</p>', section: null } },
    })
    expect(within(await card('话题箭头更大')).getByText('最新')).toBeInTheDocument()
  })

  it('keeps what was typed when publishing fails', async () => {
    renderAt('/admin?tab=updates', backend({ conflict: true }).handler)
    await openNew()
    type(/^标题/, '写好的')
    write('<p>正文</p>')
    fireEvent.click(screen.getByRole('button', { name: '发布' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: /^发布/ })).getByRole('button', { name: '发布' }))
    expect(await screen.findByText(/刚刚有人发布了一版/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /^标题/ })).toHaveValue('写好的')
  })

  it('needs both an English title and text, or neither', async () => {
    renderAt('/admin?tab=updates', backend().handler)
    await openNew()
    type(/^标题/, '标题')
    write('<p>正文</p>')
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    type(/^标题/, 'Title')
    expect(screen.getByText('英文还没写正文')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发布' })).toBeDisabled()
    write('<p>Text</p>')
    expect(screen.getByRole('button', { name: '发布' })).toBeEnabled()
    // 换回中文，写的还在
    fireEvent.click(screen.getByRole('button', { name: '中文' }))
    expect(screen.getByRole('textbox', { name: '正文' })).toHaveTextContent('正文')
  })

  it('asks before throwing away unsaved text', async () => {
    const { handler, sent } = backend()
    renderAt('/admin?tab=updates', handler)
    await openNew()
    type(/^标题/, '写到一半')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: '不要刚写的了？' })).getByRole('button', { name: '不要了' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /^标题/ })).toBeNull())
    expect(sent).toHaveLength(0)
  })

  it('saves an unsaved draft when leaving the page', async () => {
    const { handler, sent } = backend()
    const { router } = renderAt('/admin?tab=updates', handler)
    await openNew()
    type(/^标题/, '写到一半')
    await act(() => router.navigate('/calendar'))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ method: 'PUT', url: '/api/platform/releases/draft', body: { content: { title: '写到一半', body: null } } })
  })

  it('edits a published one without changing its version', async () => {
    const { handler, sent } = backend()
    renderAt('/admin?tab=updates', handler)
    fireEvent.click(within(await card('看视频能快进')).getByRole('button', { name: '编辑' }))
    expect(screen.getByTestId('release-version')).toHaveTextContent('1.1.0')
    expect(screen.queryByRole('button', { name: '发布' })).toBeNull()
    type(/^标题/, '看视频能快进后退')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByText(/改好了/)
    expect(sent[0]).toMatchObject({ method: 'PUT', url: '/api/platform/releases/r2' })
    await card('看视频能快进后退')
  })

  it('searches and deletes after asking', async () => {
    const { handler, sent } = backend()
    renderAt('/admin?tab=updates', handler)
    await card('第一版')
    const search = screen.getByRole('searchbox', { name: '搜索标题、内容' })
    fireEvent.change(search, { target: { value: '左右键' } })
    expect(screen.queryByRole('article', { name: '第一版' })).toBeNull()
    expect(screen.getByText('1 / 2 条')).toBeInTheDocument()
    fireEvent.change(search, { target: { value: '' } })

    fireEvent.click(within(await card('第一版')).getByRole('button', { name: '删除' }))
    const ask = await screen.findByRole('dialog', { name: '删除这条更新？' })
    expect(sent).toHaveLength(0)
    fireEvent.click(within(ask).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(screen.queryByRole('article', { name: '第一版' })).toBeNull())
    expect(sent).toEqual([{ method: 'DELETE', url: '/api/platform/releases/r1' }])
  })
})

describe('the bell', () => {
  it('shows the notices, counts the unread ones and marks what was opened as read', async () => {
    const { handler, sent } = backend({ platformAdmin: false })
    renderAt('/calendar', handler)
    const bell = await screen.findByRole('button', { name: '更新通知，2 条没读' })
    await waitFor(() => expect(bell).toHaveTextContent('2'))
    fireEvent.click(bell)
    const panel = within(screen.getByRole('dialog', { name: '更新通知' }))
    // 最新一条直接展开，看到不算读了，点了才算
    expect(panel.getByText('按左右键')).toBeInTheDocument()
    expect(panel.queryByText('什么都有')).toBeNull()
    fireEvent.click(panel.getByRole('button', { name: /第一版/ }))
    expect(panel.getByText('谢谢大家')).toBeInTheDocument()
    await waitFor(() => expect(bell).toHaveTextContent('1'))
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', url: '/api/releases/r1/read' }]))

    fireEvent.click(panel.getByRole('button', { name: '全部标为已读' }))
    await waitFor(() => expect(bell.textContent).toBe(''))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '更新通知' })).toBeNull()
    expect(bell).toHaveFocus()
  })

  it('the full page marks everything read', async () => {
    const { handler, sent } = backend({ platformAdmin: false })
    const { router } = renderAt('/calendar', handler)
    fireEvent.click(await screen.findByRole('button', { name: '更新通知，2 条没读' }))
    fireEvent.click(screen.getByRole('link', { name: '看全部更新' }))
    expect(await screen.findByRole('heading', { level: 1, name: '更新内容' })).toBeInTheDocument()
    expect(screen.getByText('什么都有')).toBeInTheDocument()
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', url: '/api/releases/read-all' }]))
    // 返回回到刚才那一页
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/calendar'))
  })

  it('the old address still works, in English when it was written', async () => {
    await i18n.changeLanguage('en')
    const { router } = renderAt('/activity/updates?v=r2', backend({ platformAdmin: false, locale: 'en' }).handler)
    expect(await screen.findByText('Use the arrow keys')).toBeInTheDocument()
    expect(router.state.location).toMatchObject({ pathname: '/updates', search: '?v=r2' })
    // 没写英文的整篇是中文，默认的小标题也是
    expect(screen.getByText('✨ 本次更新包括 ✨')).toBeInTheDocument()
  })

  it('on a phone the bell opens a page of its own', async () => {
    stubViewport(true)
    const { handler, sent } = backend({ platformAdmin: false })
    renderAt('/chat', handler)
    fireEvent.click(await screen.findByRole('link', { name: '更新通知，2 条没读' }))
    expect(await screen.findByRole('button', { name: /看视频能快进/ })).toHaveAttribute('aria-expanded', 'true')
    expect(sent).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /第一版/ }))
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', url: '/api/releases/r1/read' }]))
  })
})
