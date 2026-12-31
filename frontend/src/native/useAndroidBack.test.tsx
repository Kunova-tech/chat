import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { Link, RouterProvider, createMemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, Conversation, Me } from '../api/types'
import { useCallStore } from '../calls/callStore'
import { AttachmentList } from '../chat/Attachments'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { Dialog } from '../ui/Dialog'
import { SelectMenu } from '../ui/SelectMenu'
import type { ChatNativeBridge } from './bridge'
import { backStackSize } from './backStack'

// 安卓返回键：外壳发 backButton，网页先关浮层、再关弹窗、再回上一级，到了「聊天」首页让外壳放到后台

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', async (original) => ({
  ...(await original<typeof import('./bridge')>()),
  get native() {
    return shell.current
  },
  get isNativeApp() {
    return shell.current !== undefined
  },
}))

const { useAndroidBack } = await import('./useAndroidBack')

/** 假的安卓外壳：记下监听，back() 模拟按一下返回键 */
function fakeShell(withBack = true) {
  const listeners = new Map<string, Set<() => void>>()
  const minimize = vi.fn(async () => {})
  shell.current = {
    getInfo: async () => ({ version: '9.9.9', versionCode: 90909, platform: 'android', pushProvider: 'none', dev: false }),
    setTheme: async () => {},
    addListener: ((event: string, callback: () => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(callback)
      listeners.set(event, set)
      return { remove: () => set.delete(callback) }
    }) as unknown as ChatNativeBridge['addListener'],
    ...(withBack ? { minimize } : {}),
  }
  return {
    minimize,
    listening: () => (listeners.get('backButton')?.size ?? 0) > 0,
    back: () => act(() => listeners.get('backButton')?.forEach((callback) => callback())),
  }
}

function Root({ children }: { children: ReactNode }) {
  useAndroidBack()
  return children
}

function renderHere(ui: ReactNode, path = '/chat/c/d1') {
  const router = createMemoryRouter([{ path: '*', element: <Root>{ui}</Root> }], { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  localStorage.clear()
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  useCallStore.setState({ incoming: null, current: null })
})

afterEach(() => {
  shell.current = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Android back button', () => {
  it('closes a dropdown inside a dialog first, then the dialog, then goes up a level, then minimizes', async () => {
    const app = fakeShell()
    stubViewport(true)
    function Page() {
      const [open, setOpen] = useState(true)
      const [value, setValue] = useState<'a' | 'b'>('a')
      return (
        <>
          <Link to="/chat" data-app-back>
            Back
          </Link>
          <Dialog open={open} title="Add someone" onClose={() => setOpen(false)}>
            <SelectMenu label="Department" value={value} onChange={setValue}
              options={[{ value: 'a', label: 'Finance' }, { value: 'b', label: 'Design' }]} />
          </Dialog>
        </>
      )
    }
    const router = renderHere(<Page />)
    await waitFor(() => expect(app.listening()).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Department Finance' }))
    expect(screen.getByRole('listbox', { name: 'Department' })).toBeInTheDocument()

    app.back()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Add someone' })).toBeInTheDocument()

    app.back()
    expect(screen.queryByRole('dialog', { name: 'Add someone' })).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/chat/c/d1')

    app.back()
    expect(router.state.location.pathname).toBe('/chat')
    expect(app.minimize).not.toHaveBeenCalled()

    app.back()
    expect(app.minimize).toHaveBeenCalledOnce()
    expect(backStackSize()).toBe(0)
  })

  it('closes the picture viewer (which handles cancel itself) before leaving the page', async () => {
    const app = fakeShell()
    stubViewport(true)
    const photo: Attachment = {
      id: 'p1', fileName: 'photo.jpg', mimeType: 'image/jpeg', size: 10, width: 100, height: 80, image: true, thumbnail: false,
    }
    const router = renderHere(<AttachmentList attachments={[photo]} />)
    await waitFor(() => expect(app.listening()).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'View photo.jpg' }))
    expect(screen.getByRole('dialog', { name: 'Photos and videos' })).toBeInTheDocument()

    app.back()
    expect(screen.queryByRole('dialog', { name: 'Photos and videos' })).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/chat/c/d1')
    // 没有返回按钮可点：按地址回聊天列表
    app.back()
    expect(router.state.location.pathname).toBe('/chat')
  })

  it('a ringing call only sends the app to the background', async () => {
    const app = fakeShell()
    stubViewport(true)
    const router = renderHere(<p>chat</p>)
    await waitFor(() => expect(app.listening()).toBe(true))
    act(() => useCallStore.setState({ incoming: { callId: 'k1', conversationId: 'd1' } as never }))
    app.back()
    expect(app.minimize).toHaveBeenCalledOnce()
    expect(router.state.location.pathname).toBe('/chat/c/d1')
  })

  it('other tabs go back to Chat', async () => {
    const app = fakeShell()
    stubViewport(true)
    const router = renderHere(<p>calendar</p>, '/calendar')
    await waitFor(() => expect(app.listening()).toBe(true))
    app.back()
    expect(router.state.location.pathname).toBe('/chat')
  })

  it('an older shell without minimize is not listened to (it does not send backButton anyway)', async () => {
    const app = fakeShell(false)
    renderHere(<p>chat</p>)
    await act(() => Promise.resolve())
    expect(app.listening()).toBe(false)
  })
})

describe('Android back button in the app', () => {
  const me: Me = {
    id: 'u1', email: 'ana@kunzz.example', displayName: 'Ana', companyName: 'Kunzz', role: 'employee', locale: 'en',
    theme: 'system', policyAccepted: true, avatarUrl: null,
  } as Me
  const chat = {
    id: 'd1', teamId: null, type: 'dm', name: null, topic: null, isPrivate: false, isDefault: false, lastSeq: 0,
    lastReadSeq: 0, unreadCount: 0, lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false,
    pinPosition: null, recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone',
  } as unknown as Conversation
  const people = [
    { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
    { id: 'u2', displayName: 'Wang', email: 'wang@kunzz.example', avatarUrl: null, active: true },
  ]
  const backend = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats' && method === 'GET') return { status: 200, body: [chat] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
      const ids = u.searchParams.get('ids')!.split(',')
      return { status: 200, body: people.filter((p) => ids.includes(p.id)) }
    }
    if (u.pathname === '/api/users') return { status: 200, body: people.filter((p) => p.id !== 'u1') }
    if (url.startsWith('/api/conversations/') && url.includes('/messages') && method === 'GET') {
      return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
    }
    return { status: 404, body: { code: 'unknown' } }
  }

  it('sticker panel first, then the conversation’s own back, then minimize at Chat', async () => {
    const app = fakeShell()
    stubViewport(true)
    const { router } = renderAt('/chat/c/d1', backend)
    // 手机上表情和贴纸是一个按钮，先开表情，在面板下面换到贴纸
    fireEvent.click(await screen.findByRole('button', { name: 'Emoji and stickers' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Stickers' }))
    expect(await screen.findByRole('dialog', { name: 'Stickers' })).toBeInTheDocument()
    await waitFor(() => expect(app.listening()).toBe(true))

    app.back()
    expect(screen.queryByRole('dialog', { name: 'Stickers' })).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/chat/c/d1')

    app.back()
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    app.back()
    expect(app.minimize).toHaveBeenCalledOnce()
  })

  it('closes the status sheet on the More page first, then goes to chats, then to the background', async () => {
    const app = fakeShell()
    stubViewport(true)
    const { router } = renderAt('/chat', backend)
    fireEvent.click(await screen.findByRole('link', { name: 'Open my menu' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Set status/ }))
    expect(await screen.findByRole('dialog', { name: 'Set status' })).toBeInTheDocument()
    await waitFor(() => expect(app.listening()).toBe(true))

    app.back()
    expect(screen.queryByRole('dialog', { name: 'Set status' })).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/more')
    app.back()
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    expect(app.minimize).not.toHaveBeenCalled()
    app.back()
    expect(app.minimize).toHaveBeenCalledOnce()
  })
})
