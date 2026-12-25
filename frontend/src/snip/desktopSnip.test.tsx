import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./loadImage', () => ({
  loadForEditing: vi.fn(async () => ({ source: document.createElement('canvas'), width: 800, height: 600 })),
}))

const dm = {
  id: 'c2', teamId: null, type: 'dm', name: null, topic: null, isPrivate: false, isDefault: false, lastSeq: 0, lastReadSeq: 0,
  unreadCount: 0, lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false, pinPosition: null,
  recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone', iconUrl: null,
}

/** 假的新版桌面外壳：记下网页注册的「截图回来了」监听，测试里手动调它 */
function fakeShell(state = { shortcut: 'Alt+A', registered: true, options: ['Alt+A', 'Ctrl+Alt+A'] }) {
  let onShot: ((png: Uint8Array, info?: { annotated?: boolean }) => void) | null = null
  const bridge = {
    setUnreadCount: vi.fn(),
    notify: vi.fn(),
    onNavigate: () => () => undefined,
    getAutostart: async () => true,
    setAutostart: async (on: boolean) => on,
    getInfo: async () => ({ version: '0.2.0', packaged: true }),
    startSnip: vi.fn(),
    onSnipShot: (cb: (png: Uint8Array, info?: { annotated?: boolean }) => void) => {
      onShot = cb
      return () => {
        onShot = null
      }
    },
    getSnipShortcut: vi.fn(async () => state),
    setSnipShortcut: vi.fn(async (shortcut: string) => ({ ...state, shortcut })),
  }
  return { bridge, shoot: (png: Uint8Array, info?: { annotated?: boolean }) => onShot?.(png, info) }
}

beforeEach(() => {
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
  Reflect.deleteProperty(navigator, 'clipboard')
})

// 桌面版的桥在模块加载时读取（desktop/bridge.ts）：先放好假的桥，再重新加载
async function loadWith(bridge: Record<string, unknown>) {
  vi.stubGlobal('chatDesktop', bridge)
  vi.resetModules()
  const i18n = (await import('../i18n')).default
  await i18n.changeLanguage('zh')
}

describe('desktop app screenshot', () => {
  it('scissors asks the shell for its full-screen snip; the shot it sends back opens in the editor', async () => {
    const { bridge, shoot } = fakeShell()
    await loadWith(bridge)
    const getDisplayMedia = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } })
    const { renderAt } = await import('../test/render')
    renderAt('/chat/c/c2', (url) => {
      if (url === '/api/me') return { status: 200, body: { id: 'u1', email: 'a@x', displayName: 'Ana', policyAccepted: true, theme: 'dark' } }
      if (url === '/api/teams') return { status: 200, body: [] }
      if (url === '/api/chats') return { status: 200, body: [dm] }
      if (url.startsWith('/api/users')) return { status: 200, body: [] }
      if (url.includes('/messages')) return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
      return { status: 404, body: { code: 'unknown' } }
    })
    fireEvent.click(await screen.findByRole('button', { name: '截图' }))
    expect(bridge.startSnip).toHaveBeenCalled()
    expect(getDisplayMedia).not.toHaveBeenCalled()

    act(() => shoot(new Uint8Array([0x89, 0x50, 0x4e, 0x47])))
    const editor = await screen.findByRole('dialog', { name: '截图' })
    expect(editor).toBeInTheDocument()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
  })

  it('a shot already annotated in the shell overlay goes straight into the message box', async () => {
    const { bridge, shoot } = fakeShell()
    await loadWith(bridge)
    const { renderAt } = await import('../test/render')
    renderAt('/chat/c/c2', (url) => {
      if (url === '/api/me') return { status: 200, body: { id: 'u1', email: 'a@x', displayName: 'Ana', policyAccepted: true, theme: 'dark' } }
      if (url === '/api/teams') return { status: 200, body: [] }
      if (url === '/api/chats') return { status: 200, body: [dm] }
      if (url.startsWith('/api/users')) return { status: 200, body: [] }
      if (url.includes('/messages')) return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
      return { status: 404, body: { code: 'unknown' } }
    })
    await screen.findByRole('button', { name: '截图' })
    act(() => shoot(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { annotated: true }))
    expect(await screen.findByRole('img', { name: /^截图.*.png$/ })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: '截图' })).toBeNull()
  })

  // 新外壳有 readClipboardImage：框选后「完成」只放进剪贴板，网页问「刚截的图，要发吗？」；「发到聊天」的已经在输入框里了，不再问
  describe('with the clipboard notice (new shell)', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const settle = () => act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15))
    })

    async function openChat() {
      const { bridge, shoot } = fakeShell()
      const readClipboardImage = vi.fn(async () => png)
      const clipboard = Object.assign(new EventTarget(), { onclipboardchange: null })
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
      await loadWith({ ...bridge, platform: 'windows', readClipboardImage })
      const { renderAt } = await import('../test/render')
      renderAt('/chat/c/c2', (url) => {
        if (url === '/api/me') return { status: 200, body: { id: 'u1', email: 'a@x', displayName: 'Ana', policyAccepted: true, theme: 'dark' } }
        if (url === '/api/teams') return { status: 200, body: [] }
        if (url === '/api/chats') return { status: 200, body: [dm] }
        if (url.startsWith('/api/users')) return { status: 200, body: [] }
        if (url.includes('/messages')) return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
        return { status: 404, body: { code: 'unknown' } }
      })
      await screen.findByRole('button', { name: '截图' })
      const changed = (changeId: bigint) => clipboard.dispatchEvent(Object.assign(new Event('clipboardchange'), { types: ['image/png'], changeId }))
      return { shoot, changed, readClipboardImage }
    }
    const ask = () => screen.queryByRole('button', { name: '刚截的图，要发吗？' })

    it('asks about a shot that only went to the clipboard', async () => {
      const { changed } = await openChat()
      act(() => void changed(1n))
      await waitFor(() => expect(ask()).toBeInTheDocument())
    })

    it('does not ask again about a shot sent to the chat, whichever arrives first', async () => {
      const { shoot, changed, readClipboardImage } = await openChat()
      // 图先到，通知后到
      act(() => shoot(png, { annotated: true }))
      await screen.findByRole('img', { name: /^截图.*.png$/ })
      act(() => void changed(1n))
      await settle()
      expect(ask()).toBeNull()
      expect(readClipboardImage).not.toHaveBeenCalled()

      // 过了一会儿真的又截了一张：照样问
      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + 3001)
      act(() => void changed(2n))
      await waitFor(() => expect(ask()).toBeInTheDocument())

      // 通知先到，图后到：已经冒出来的收掉
      act(() => shoot(png, { annotated: true }))
      expect(ask()).toBeNull()
      await settle()
      expect(ask()).toBeNull()
    })
  })

  it('settings: pick the global shortcut, turn it off, see when another app has it', async () => {
    const { bridge } = fakeShell({ shortcut: 'Alt+A', registered: false, options: ['Alt+A', 'Ctrl+Alt+A'] })
    await loadWith(bridge)
    const { DesktopSettings } = await import('../desktop/DesktopSettings')
    render(<DesktopSettings />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Alt+A 被别的软件占用了')
    fireEvent.click(screen.getByRole('button', { name: '截图快捷键 Alt+A' }))
    fireEvent.click(screen.getByRole('option', { name: '不用快捷键' }))
    await waitFor(() => expect(bridge.setSnipShortcut).toHaveBeenCalledWith('off'))
    expect(await screen.findByText(/还可以点输入框左边的剪刀/)).toBeInTheDocument()
  })

  it('an old shell without screenshots shows no shortcut setting', async () => {
    const { bridge } = fakeShell()
    const old = { ...bridge, getSnipShortcut: undefined, setSnipShortcut: undefined, startSnip: undefined, onSnipShot: undefined }
    await loadWith(old)
    const { DesktopSettings } = await import('../desktop/DesktopSettings')
    render(<DesktopSettings />)
    // 等开机自动启动那一行出来（版本号在「关于」里，不在这里）
    await screen.findByRole('switch', { name: /开机自动启动/ })
    expect(screen.queryByText('截图快捷键')).toBeNull()
  })
})
