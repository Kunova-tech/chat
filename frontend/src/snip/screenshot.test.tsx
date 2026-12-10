import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 截屏换成假的：support 决定能不能截，截出来是一张固定的 PNG
const capture = vi.hoisted(() => ({ support: 'ok' as 'ok' | 'insecure' | 'unsupported', fail: false }))
vi.mock('./captureWeb', async (original) => ({
  ...(await original<typeof import('./captureWeb')>()),
  captureSupport: () => capture.support,
  captureScreen: vi.fn(async (name: string) => {
    if (capture.fail) throw new Error('no frame')
    return new File(['png'], name, { type: 'image/png' })
  }),
}))
vi.mock('./loadImage', () => ({
  loadForEditing: vi.fn(async () => {
    const source = document.createElement('canvas')
    return { source, width: 800, height: 600 }
  }),
}))

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  capture.support = 'ok'
  capture.fail = false
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => {
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
      if (!(key in target)) target[key] = vi.fn()
      return target[key]
    },
    set: () => true,
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  URL.createObjectURL = vi.fn(() => 'blob:shot')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const chat = {
  id: 'g1', teamId: null, type: 'group', name: '项目组', topic: null, isPrivate: false, isDefault: false, lastSeq: 0,
  lastReadSeq: 0, unreadCount: 0, lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false,
  pinPosition: null, recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone', iconUrl: null,
}

function backend(url: string, init?: RequestInit) {
  const u = new URL(url, 'http://x')
  const method = init?.method ?? 'GET'
  if (url === '/api/me') {
    return {
      status: 200,
      body: {
        id: 'u1', email: 'ana@kunzz.example', displayName: 'Ana', companyName: 'K', role: 'employee', locale: 'zh-CN',
        theme: 'system', policyAccepted: true, avatarUrl: null,
      },
    }
  }
  if (url === '/api/auth/csrf') return { status: 204 }
  if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
  if (url === '/api/teams') return { status: 200, body: [] }
  if (url === '/api/chats') return { status: 200, body: [chat] }
  if (u.pathname === '/api/users') return { status: 200, body: [] }
  if (url === '/api/presence/status') return { status: 200, body: {} }
  if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
  return { status: 404, body: { code: 'unknown' } }
}

describe('screenshot from the composer', () => {
  it('scissors → screenshot editor → the picture lands in the message box', async () => {
    stubViewport(false)
    renderAt('/chat/c/g1', backend)
    fireEvent.click(await screen.findByRole('button', { name: '截图' }))
    const editor = await screen.findByRole('dialog', { name: '截图' })
    await within(editor).findByRole('img', { name: '正在编辑的图片' })
    fireEvent.click(within(editor).getByRole('button', { name: '放进输入框' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '截图' })).toBeNull())
    expect(await screen.findByRole('img', { name: /^截图-\d{8}-\d{6}\.png$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^编辑 截图-/ })).toBeInTheDocument()
  })

  it('Ctrl+Alt+A takes a screenshot too', async () => {
    stubViewport(false)
    renderAt('/chat/c/g1', backend)
    await screen.findByRole('button', { name: '截图' })
    fireEvent.keyDown(window, { key: 'a', ctrlKey: true, altKey: true })
    expect(await screen.findByRole('dialog', { name: '截图' })).toBeInTheDocument()
  })

  it('on a Mac, Control+Option+A (key "å") takes a screenshot and the hints use Mac keys', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    )
    stubViewport(false)
    renderAt('/chat/c/g1', backend)
    const button = await screen.findByRole('button', { name: '截图' })
    expect(button).toHaveAttribute('title', '截图（⌃⌥A）')
    fireEvent.keyDown(window, { key: 'å', code: 'KeyA', ctrlKey: true, altKey: true })
    expect(await screen.findByRole('dialog', { name: '截图' })).toBeInTheDocument()
  })

  it('on a Mac LAN address it explains the Mac screenshot keys', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15')
    capture.support = 'insecure'
    stubViewport(false)
    renderAt('/chat/c/g1', backend)
    fireEvent.click(await screen.findByRole('button', { name: '截图' }))
    expect(await screen.findByText(/Control\+Shift\+Command\+4/)).toBeInTheDocument()
    expect(screen.queryByText(/Win\+Shift\+S/)).toBeNull()
  })

  it('on a LAN address it explains Win+Shift+S and Ctrl+V instead', async () => {
    capture.support = 'insecure'
    stubViewport(false)
    renderAt('/chat/c/g1', backend)
    fireEvent.click(await screen.findByRole('button', { name: '截图' }))
    expect(await screen.findByText(/Win\+Shift\+S/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: '截图' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '知道了' }))
    expect(screen.queryByText(/Win\+Shift\+S/)).toBeNull()
  })

  it('says so when the capture fails', async () => {
    capture.fail = true
    stubViewport(false)
    renderAt('/chat/c/g1', backend)
    fireEvent.click(await screen.findByRole('button', { name: '截图' }))
    expect(await screen.findByText(/没截到屏幕/)).toBeInTheDocument()
  })

  it('no scissors on phones (no screen capture there)', async () => {
    stubViewport(true)
    renderAt('/chat/c/g1', backend)
    await screen.findByRole('button', { name: '添加文件' })
    expect(screen.queryByRole('button', { name: '截图' })).toBeNull()
  })
})
