import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import type { ChatDesktopBridge } from '../desktop/bridge'
import i18n from '../i18n'
import { setAskShot } from '../lib/askShot'
import type { ChatNativeBridge, GalleryItem } from '../native/bridge'
import { resetGalleryForTests } from '../native/gallery'
import { copyImage } from '../snip/imageClipboard'
import { ownImageWritten } from '../snip/ownImage'
import { stubViewport } from '../test/media'
import { addFiles, removeDraft, useAttachmentDrafts } from './attachmentDrafts'
import { COPIED_IMAGE_TTL, useCopiedImage } from './copiedImage'
import type { MemberMap } from './names'
import { useShotSuggestion } from './shotSuggestion'

// 截完图，输入框上方冒出「刚截的图，要发吗？」：点一下像粘贴一样放进来，点之前不读、不传

const shell = vi.hoisted(() => ({
  native: undefined as Partial<ChatNativeBridge> | undefined,
  desktop: undefined as Partial<ChatDesktopBridge> | undefined,
}))
vi.mock('../native/bridge', async (original) => ({
  ...(await original<typeof import('../native/bridge')>()),
  get native() {
    return shell.native
  },
  get isNativeApp() {
    return shell.native !== undefined
  },
}))
vi.mock('../desktop/bridge', async (original) => ({
  ...(await original<typeof import('../desktop/bridge')>()),
  get desktop() {
    return shell.desktop
  },
}))
const uploadFile = vi.hoisted(() => vi.fn(() => new Promise(() => {})))
vi.mock('../api/files', async (original) => ({ ...(await original<typeof import('../api/files')>()), uploadFile }))

const { Composer } = await import('./Composer')
const { useShotSuggestions } = await import('./useShotSuggestions')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])
const chat = (id: string) => ({ id, teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' }) as unknown as Conversation

/** 登录后的外框在听（AppShell），里面开着一个聊天；open 是 null 就是在别的页面（没有输入框） */
function Shell({ open }: { open: string | null }) {
  useShotSuggestions()
  return open && <Composer key={open} conversation={chat(open)} members={members} placeholder="发消息" autoFocus={false} />
}

function setup(open: string | null = 'c1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  const page = (id: string | null) => (
    <QueryClientProvider client={client}>
      <Shell open={id} />
    </QueryClientProvider>
  )
  const view = render(page(open))
  return { ...view, goTo: (id: string | null) => view.rerender(page(id)) }
}

/** 浏览器的剪贴板（Chrome、Edge 144 起有「变了」的通知） */
class FakeClipboard extends EventTarget {
  onclipboardchange = null
  read = vi.fn(async (): Promise<unknown[]> => [{ types: ['image/png'], getType: async () => new Blob(['shot'], { type: 'image/png' }) }])
  write = vi.fn(async () => {})
}
let clipboard: FakeClipboard
let changes = 0n

/** 之后再点「让不让读」：读剪贴板等着，返回「允许」 */
function readWaits() {
  let allow = () => {}
  clipboard.read.mockImplementationOnce(() => new Promise((resolve) => {
    allow = () => resolve([{ types: ['image/png'], getType: async () => new Blob(['shot'], { type: 'image/png' }) }])
  }))
  return () => act(async () => {
    allow()
    await new Promise((resolve) => setTimeout(resolve, 15))
  })
}

function browser(permission: 'granted' | 'prompt' | 'denied' = 'prompt') {
  clipboard = new FakeClipboard()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
  const query = vi.fn(async () => ({ state: permission }))
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } })
  return { query }
}

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 15))
})
/** 剪贴板变成了这几种内容；同一次变化的号码一样 */
async function clipboardBecomes(types: string[], changeId: bigint = ++changes) {
  clipboard.dispatchEvent(Object.assign(new Event('clipboardchange'), { types, changeId }))
  await settle()
}
const screenshot = () => clipboardBecomes(['image/png'])

const ask = () => screen.queryByRole('button', { name: '刚截的图，要发吗？' })
const dismiss = () => screen.getByRole('button', { name: '不发' })
const bars = () => document.querySelectorAll('.paste-image-bar')
const thumb = () => document.querySelector('.paste-image-bar img')
const drafts = (id = 'c1') => useAttachmentDrafts.getState().byConversation[id] ?? []
const picture = (name = 'a.png') => new File(['x'], name, { type: 'image/png' })

const setProperty = (target: object, name: string, value: unknown) => Object.defineProperty(target, name, { configurable: true, value })

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  stubViewport(false)
  localStorage.clear()
  setAskShot(true)
  ownImageWritten(false)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  useShotSuggestion.setState({ droppedAt: 0 })
  resetGalleryForTests()
  uploadFile.mockClear()
  useCopiedImage.setState({ image: null })
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  vi.stubGlobal('ClipboardItem', class {})
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  let blobs = 0
  URL.createObjectURL = vi.fn(() => `blob:${++blobs}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  shell.native = undefined
  shell.desktop = undefined
  useShotSuggestion.getState().clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const name of ['clipboard', 'permissions', 'userAgent']) Reflect.deleteProperty(navigator, name)
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('浏览器：什么算截图', () => {
  it('剪贴板里只有图片才问', async () => {
    browser()
    setup()
    await screenshot()
    expect(ask()).toBeInTheDocument()
  })

  it.each([
    ['从网页复制的图片', ['text/html', 'image/png']],
    ['Word、Excel 里复制的', ['text/plain', 'text/html', 'text/rtf', 'image/png']],
    ['一段字', ['text/plain']],
    ['认不出的内容', []],
  ])('%s不问', async (_, types) => {
    const { query } = browser('granted')
    setup()
    await clipboardBecomes(types)
    expect(ask()).toBeNull()
    expect(query).not.toHaveBeenCalled()
    expect(clipboard.read).not.toHaveBeenCalled()
  })

  it.each([
    ['Firefox、Safari（没有这个通知）', () => Reflect.deleteProperty(clipboard, 'onclipboardchange')],
    ['局域网 http 地址（没有 navigator.clipboard）', () => setProperty(navigator, 'clipboard', undefined)],
    ['安卓的浏览器（截图不进剪贴板）', () => setProperty(navigator, 'userAgent', 'Mozilla/5.0 (Linux; Android 16) Chrome/150 Mobile')],
  ])('%s：什么都不出，也不听', async (_, missing) => {
    browser('granted')
    const heard = vi.spyOn(clipboard, 'addEventListener')
    missing()
    setup()
    await screenshot()
    expect(ask()).toBeNull()
    expect(heard).not.toHaveBeenCalled()
  })
})

describe('浏览器：点了才放进来', () => {
  it('没允许过读剪贴板：只画图标，不读、不弹；点了才读，读到的进发图预览', async () => {
    browser('prompt')
    setup()
    await screenshot()
    expect(ask()).toBeInTheDocument()
    expect(thumb()).toBeNull()
    expect(clipboard.read).not.toHaveBeenCalled()

    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(clipboard.read).toHaveBeenCalledTimes(1)
    expect(drafts()[0]).toMatchObject({ name: 'image.png', type: 'image/png', size: 4 })
    expect(document.querySelector('.draft-photo-viewer')).toBeInTheDocument()
    expect(bars()).toHaveLength(0)
  })

  it('已经允许过：马上有缩略图；点之前不传，点了不用再读', async () => {
    browser('granted')
    setup()
    await screenshot()
    expect(thumb()).toHaveAttribute('src', 'blob:1')
    expect(clipboard.read).toHaveBeenCalledTimes(1)
    expect(uploadFile).not.toHaveBeenCalled()
    expect(drafts()).toHaveLength(0)

    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(clipboard.read).toHaveBeenCalledTimes(1)
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(bars()).toHaveLength(0)
    // 缩略图的地址放掉了
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
  })

  it('浏览器没让读、剪贴板里已经没有图：在原处说明，不放东西进来', async () => {
    browser('prompt')
    setup()
    await screenshot()
    clipboard.read.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    fireEvent.click(ask()!)
    expect(await screen.findByRole('button', { name: '浏览器没让读剪贴板，可以在网站设置里允许「剪贴板」' })).toBeInTheDocument()

    clipboard.read.mockResolvedValueOnce([{ types: ['text/plain'], getType: async () => new Blob(['hi']) }])
    fireEvent.click(screen.getByRole('button', { name: /浏览器没让读剪贴板/ }))
    expect(await screen.findByRole('button', { name: '剪贴板里没有图片' })).toBeInTheDocument()
    expect(drafts()).toHaveLength(0)
  })

  it('网站设置里已经禁止读剪贴板：问了也放不进来，不问', async () => {
    browser('denied')
    setup()
    await screenshot()
    expect(ask()).toBeNull()
  })

  it('等的时候点了 ×：图读到了也不放进来', async () => {
    browser('prompt')
    setup()
    await screenshot()
    const allow = readWaits()
    fireEvent.click(ask()!)
    fireEvent.click(dismiss())
    await allow()
    expect(drafts()).toHaveLength(0)
    expect(uploadFile).not.toHaveBeenCalled()
    expect(bars()).toHaveLength(0)
  })

  it('等的时候自己按 Ctrl V 贴了：不会再放一张一样的', async () => {
    browser('prompt')
    setup()
    await screenshot()
    const allow = readWaits()
    fireEvent.click(ask()!)
    act(() => void addFiles('c1', [picture()]))
    await allow()
    expect(drafts()).toHaveLength(1)
  })

  it('等的时候过了两分钟、那一条自己没了：点过的照样放进来', async () => {
    browser('prompt')
    setup()
    await screenshot()
    const allow = readWaits()
    fireEvent.click(ask()!)
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + COPIED_IMAGE_TTL)
    act(() => useShotSuggestion.getState().refresh())
    expect(ask()).toBeNull()
    await allow()
    expect(drafts()).toHaveLength(1)
  })

  it('已经放满 10 个文件：放不进去，那一条留着，拿掉一个再点就行', async () => {
    browser('granted')
    setup()
    act(() => void addFiles('c1', Array.from({ length: 10 }, (_, i) => new File(['x'], `${i}.txt`, { type: 'text/plain' }))))
    await screenshot()
    fireEvent.click(ask()!)
    await settle()
    expect(drafts()).toHaveLength(10)
    expect(ask()).toBeInTheDocument()

    act(() => removeDraft('c1', drafts()[0].key))
    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts().at(-1)?.type).toBe('image/png'))
    expect(ask()).toBeNull()
  })

  it('读屏软件：冒出来、出了问题都会念（同一个 status 里换字）', async () => {
    browser('prompt')
    setup()
    const said = document.querySelector('.composer .visually-hidden[role="status"]:empty')!
    expect(said).toBeInTheDocument()
    await screenshot()
    expect(said).toHaveTextContent('刚截的图，要发吗？')
    clipboard.read.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    fireEvent.click(ask()!)
    await waitFor(() => expect(said).toHaveTextContent('浏览器没让读剪贴板'))
    expect(said).toBeInTheDocument()
  })

  it('等浏览器问让不让读的时候接着打字：打的字还在', async () => {
    browser('prompt')
    setup()
    await screenshot()
    let allow = () => {}
    clipboard.read.mockImplementationOnce(() => new Promise((resolve) => {
      allow = () => resolve([{ types: ['image/png'], getType: async () => new Blob(['shot'], { type: 'image/png' }) }])
    }))
    fireEvent.click(ask()!)
    fireEvent.change(document.querySelector('.composer textarea')!, { target: { value: '看这里', selectionStart: 3 } })
    await act(async () => allow())
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(screen.getByRole('textbox', { name: '添加说明…' })).toHaveValue('看这里')
  })

  it('等的时候已经切到别的聊天：不放进原来那个，在新的聊天里还能点', async () => {
    browser('prompt')
    const { goTo } = setup()
    await screenshot()
    let allow = () => {}
    clipboard.read.mockImplementationOnce(() => new Promise((resolve) => {
      allow = () => resolve([{ types: ['image/png'], getType: async () => new Blob(['shot'], { type: 'image/png' }) }])
    }))
    fireEvent.click(ask()!)
    goTo('c2')
    await act(async () => allow())
    await settle()
    expect(drafts('c1')).toHaveLength(0)
    expect(drafts('c2')).toHaveLength(0)
    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts('c2')).toHaveLength(1))
  })

  it('Mac 上允许过也不自己读（系统会弹窗问），点了才读', async () => {
    browser('granted')
    setProperty(navigator, 'userAgent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/150')
    setup()
    await screenshot()
    expect(ask()).toBeInTheDocument()
    expect(clipboard.read).not.toHaveBeenCalled()
    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts()).toHaveLength(1))
  })
})

describe('什么时候不再问', () => {
  it('点了 ×：没了，同一次变化在刷新后、别的标签页里也不再冒；新截的照样问', async () => {
    browser('granted')
    const first = setup()
    await clipboardBecomes(['image/png'], 700n)
    fireEvent.click(dismiss())
    expect(bars()).toHaveLength(0)
    first.unmount()

    setup()
    await clipboardBecomes(['image/png'], 700n)
    expect(ask()).toBeNull()
    await clipboardBecomes(['image/png'], 701n)
    expect(ask()).toBeInTheDocument()
    // 存下来的只有处理过的号码
    expect(Object.entries({ ...localStorage })).toEqual(expect.arrayContaining([['chat:shots-handled', '["700"]']]))
    expect(JSON.stringify({ ...localStorage })).not.toContain('blob:')
  })

  it('电脑上点了 ×，光标回到输入框', async () => {
    browser()
    setup()
    await screenshot()
    fireEvent.click(dismiss())
    expect(document.activeElement).toBe(document.querySelector('.composer textarea'))
  })

  it('两分钟后自己消失', async () => {
    vi.useFakeTimers()
    browser()
    setup()
    clipboard.dispatchEvent(Object.assign(new Event('clipboardchange'), { types: ['image/png'], changeId: ++changes }))
    await act(() => vi.advanceTimersByTimeAsync(COPIED_IMAGE_TTL - 1))
    expect(ask()).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(ask()).toBeNull()
  })

  it('页面在后台计时器停了：回来时按时间再看一次', async () => {
    browser()
    setup()
    await screenshot()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + COPIED_IMAGE_TTL + 1000)
    expect(ask()).toBeInTheDocument()
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(ask()).toBeNull()
  })

  it('在另一个标签页处理过了：回到这一页时收掉', async () => {
    browser()
    setup()
    await clipboardBecomes(['image/png'], 900n)
    localStorage.setItem('chat:shots-handled', '["900"]')
    act(() => void window.dispatchEvent(new Event('focus')))
    expect(ask()).toBeNull()
  })

  it('后来复制了一段字：还没读出来的收掉，已经读出来的留着', async () => {
    browser('prompt')
    const first = setup()
    await screenshot()
    await clipboardBecomes(['text/plain'])
    expect(ask()).toBeNull()
    first.unmount()

    browser('granted')
    setup()
    await screenshot()
    await clipboardBecomes(['text/plain'])
    expect(ask()).toBeInTheDocument()
    clipboard.read.mockResolvedValue([])
    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts()).toHaveLength(1))
  })

  it('又截了一张：换成新的那张，旧缩略图放掉', async () => {
    browser('granted')
    setup()
    await screenshot()
    await screenshot()
    expect(bars()).toHaveLength(1)
    expect(thumb()).toHaveAttribute('src', 'blob:2')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
  })

  it('自己往输入框里放了图（粘贴、「+」、拖进来都走 addFiles）：收掉；放的是别的文件就留着', async () => {
    browser('granted')
    setup()
    await screenshot()
    act(() => void addFiles('c1', [new File(['x'], 'a.pdf', { type: 'application/pdf' })]))
    expect(ask()).toBeInTheDocument()
    act(() => void addFiles('c1', [picture()]))
    expect(ask()).toBeNull()
  })

  it('缩略图还在读的时候自己粘贴了：读完也不再冒出来', async () => {
    browser('granted')
    setup()
    let read = () => {}
    clipboard.read.mockImplementationOnce(() => new Promise((resolve) => {
      read = () => resolve([{ types: ['image/png'], getType: async () => new Blob(['shot'], { type: 'image/png' }) }])
    }))
    await screenshot()
    act(() => void addFiles('c1', [picture()]))
    const before = vi.mocked(URL.createObjectURL).mock.calls.length
    await act(async () => read())
    await settle()
    expect(ask()).toBeNull()
    // 白做的缩略图也放掉
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(`blob:${before + 1}`)
  })

  it('自己「复制图片」：不问，手里还没读的那条也收掉（剪贴板里已经不是它了）；之后真的截图照样问', async () => {
    browser('prompt')
    setup()
    await screenshot()
    clipboard.write.mockImplementation(async () => {
      queueMicrotask(() => clipboard.dispatchEvent(Object.assign(new Event('clipboardchange'), { types: ['image/png'], changeId: ++changes })))
    })
    await act(async () => void (await copyImage(new Blob(['x'], { type: 'image/png' }))))
    await settle()
    expect(ask()).toBeNull()

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1001)
    await screenshot()
    expect(ask()).toBeInTheDocument()
  })

  it('大图还没复制完就切走了：回来时补的那次通知不问；另一个标签页收到同一次变化也不问', async () => {
    browser('granted')
    const { unmount } = setup()
    vi.mocked(document.hasFocus).mockReturnValue(false)
    await act(async () => void (await copyImage(new Blob(['x'], { type: 'image/png' }))))
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 30_000)
    vi.mocked(document.hasFocus).mockReturnValue(true)
    const mine = ++changes
    await clipboardBecomes(['image/png'], mine)
    expect(ask()).toBeNull()
    unmount()

    // 另一个标签页：没有「自己写过」的记录，靠号码认
    setup()
    await clipboardBecomes(['image/png'], mine)
    expect(ask()).toBeNull()
    await screenshot()
    expect(ask()).toBeInTheDocument()
  })

  it('退出登录（外框没了）：收掉，不再听，缩略图放掉', async () => {
    browser('granted')
    const view = setup()
    await screenshot()
    view.unmount()
    expect(useShotSuggestion.getState().shot).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
    clipboard.read.mockClear()
    await screenshot()
    expect(clipboard.read).not.toHaveBeenCalled()
  })

  it('设置里关掉：已经冒出来的收掉，不听也不读；再打开又有', async () => {
    browser('granted')
    setup()
    await screenshot()
    act(() => setAskShot(false))
    expect(ask()).toBeNull()
    clipboard.read.mockClear()
    await screenshot()
    expect(ask()).toBeNull()
    expect(clipboard.read).not.toHaveBeenCalled()
    act(() => setAskShot(true))
    await screenshot()
    expect(ask()).toBeInTheDocument()
  })
})

describe('在哪出', () => {
  it('在日历这些没有输入框的页面截的，再进聊天也有；换到别的聊天还在', async () => {
    browser()
    const { goTo } = setup(null)
    await screenshot()
    expect(bars()).toHaveLength(0)
    goTo('c1')
    expect(ask()).toBeInTheDocument()
    goTo('c2')
    expect(ask()).toBeInTheDocument()
  })

  it('冒出来时不抢焦点，打到一半的字和光标不动', async () => {
    browser('granted')
    setup()
    const box = document.querySelector<HTMLTextAreaElement>('.composer textarea')!
    box.focus()
    fireEvent.change(box, { target: { value: '打到一半' } })
    box.setSelectionRange(2, 2)
    await screenshot()
    expect(ask()).toBeInTheDocument()
    expect(document.activeElement).toBe(box)
    expect(box).toHaveValue('打到一半')
    expect(box.selectionStart).toBe(2)
  })

  it('一次只出一条：聊天里刚复制的 → 刚截的 → 安卓剪贴板里的', async () => {
    stubViewport(true)
    const shot = app([shotItem('i5')])
    shell.native = {
      ...shot,
      clipboardImage: async () => ({ image: true, stamp: Date.now() - 5000 }),
      takeClipboardImage: async () => ({ found: false }),
      readClipboardFile: async () => ({ base64: '' }),
    }
    useCopiedImage.getState().remember({ id: 'f9', fileName: '猫.png', mimeType: 'image/png', thumbnail: true })
    setup()
    await waitFor(() => expect(useShotSuggestion.getState().shot).not.toBeNull())
    await settle()
    expect(bars()).toHaveLength(1)
    expect(screen.getByRole('button', { name: '粘贴刚复制的图片' })).toBeInTheDocument()

    act(() => useCopiedImage.getState().clear())
    expect(bars()).toHaveLength(1)
    expect(ask()).toBeInTheDocument()

    act(() => useShotSuggestion.getState().clear())
    expect(bars()).toHaveLength(1)
    expect(screen.getByRole('button', { name: '粘贴剪贴板里的图片' })).toBeInTheDocument()
  })

  it('点了 × 不会接着冒出安卓剪贴板里的（多半是同一张）', async () => {
    stubViewport(true)
    shell.native = {
      ...app([shotItem('i5')]),
      clipboardImage: async () => ({ image: true, stamp: 1234567 + Date.now() }),
      takeClipboardImage: async () => ({ found: false }),
      readClipboardFile: async () => ({ base64: '' }),
    }
    setup()
    await waitFor(() => expect(ask()).toBeInTheDocument())
    await settle()
    fireEvent.click(dismiss())
    expect(bars()).toHaveLength(0)
  })

  it('安卓剪贴板里的图复制得比截图早：是另一张，处理完截图接着问它', async () => {
    stubViewport(true)
    const copiedAt = Date.now() - 60_000
    shell.native = {
      ...app([shotItem('i5')]),
      clipboardImage: async () => ({ image: true, stamp: copiedAt }),
      takeClipboardImage: async () => ({ found: false }),
      readClipboardFile: async () => ({ base64: '' }),
    }
    setup()
    await waitFor(() => expect(ask()).toBeInTheDocument())
    await settle()
    fireEvent.click(dismiss())
    expect(screen.getByRole('button', { name: '粘贴剪贴板里的图片' })).toBeInTheDocument()
    expect(localStorage.getItem('chat:clipboard-image-handled')).toBeNull()
  })
})

describe('桌面版', () => {
  /** 外壳里网页读不了剪贴板，图由外壳给 */
  function desktopApp(bridge: Partial<ChatDesktopBridge>) {
    browser('denied')
    shell.desktop = bridge
  }
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

  it('旧外壳没有读图的接口：什么都不出，也不听', async () => {
    desktopApp({ platform: 'windows' })
    const heard = vi.spyOn(clipboard, 'addEventListener')
    setup()
    await screenshot()
    expect(ask()).toBeNull()
    expect(heard).not.toHaveBeenCalled()
  })

  it('Windows：收到就由外壳读出来，有缩略图；点了像粘贴一样放进来', async () => {
    const readClipboardImage = vi.fn(async () => PNG)
    desktopApp({ platform: 'windows', readClipboardImage })
    setup()
    await screenshot()
    expect(thumb()).toBeInTheDocument()
    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(drafts()[0]).toMatchObject({ type: 'image/png', size: 4 })
    expect(drafts()[0].name).toMatch(/^截图-\d{8}-\d{6}\.png$/)
    expect(readClipboardImage).toHaveBeenCalledTimes(1)
    // 网页自己不读剪贴板
    expect(clipboard.read).not.toHaveBeenCalled()
  })

  it('外壳说没有（带着文字、太大、出错）：不出', async () => {
    const readClipboardImage = vi.fn(async (): Promise<Uint8Array | null> => null)
    desktopApp({ platform: 'windows', readClipboardImage })
    setup()
    await screenshot()
    expect(ask()).toBeNull()
    readClipboardImage.mockRejectedValueOnce(new Error('gone'))
    await screenshot()
    expect(ask()).toBeNull()
  })

  it('Mac：系统会问，所以只画图标，点了才读', async () => {
    const readClipboardImage = vi.fn(async () => PNG)
    desktopApp({ platform: 'mac', readClipboardImage })
    setup()
    await screenshot()
    expect(ask()).toBeInTheDocument()
    expect(thumb()).toBeNull()
    expect(readClipboardImage).not.toHaveBeenCalled()
    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(readClipboardImage).toHaveBeenCalledTimes(1)
  })
})

/** secondsAgo 秒前截的图在相册里的样子 */
function shotItem(id: string, secondsAgo = 5): GalleryItem {
  const d = new Date(Date.now() - secondsAgo * 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`
  const time = `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
  return { id, kind: 'image', name: `Screenshot_${day}_${time}_Chrome.jpg`, type: 'image/jpeg', size: 3, width: 1080, height: 2400 }
}

/** 安卓 App 的外壳：相册里是这几项，每个文件的内容是 "abc" */
function app(items: GalleryItem[], { access = 'full', readOffsets = true }: { access?: 'full' | 'partial' | 'denied'; readOffsets?: boolean } = {}) {
  const bridge = {
    getInfo: async () => ({
      version: '0.13.0', versionCode: 1300, platform: 'android' as const, pushProvider: 'none' as const, dev: false, gallery: true, readOffsets,
    }),
    setTheme: async () => {},
    galleryAccess: vi.fn(async () => ({ access, blocked: false })),
    requestGalleryAccess: vi.fn(async () => ({ access: 'full' as const, blocked: false })),
    listGallery: vi.fn(async () => ({ items, more: false })),
    galleryThumbnail: vi.fn(async () => ({ base64: 'AAAA' })),
    readGalleryFile: vi.fn(async ({ offset }: { offset: number }) => ({ base64: offset === 0 ? btoa('abc') : '' })),
  }
  shell.native = bridge
  return bridge
}

describe('安卓 App', () => {
  beforeEach(() => {
    stubViewport(true)
  })

  it('打开 App：相册里有刚截的就问，带缩略图；点了才读原图', async () => {
    const item = shotItem('i7')
    const bridge = app([item])
    setup()
    await waitFor(() => expect(ask()).toBeInTheDocument())
    expect(thumb()).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA')
    expect(bridge.readGalleryFile).not.toHaveBeenCalled()

    fireEvent.click(ask()!)
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(drafts()[0]).toMatchObject({ name: item.name, type: 'image/jpeg', size: 3 })
    expect(bars()).toHaveLength(0)
  })

  it('点了、×过的那张：刷新、重开都不再冒，再截一张又问', async () => {
    app([shotItem('i7')])
    const first = setup()
    await waitFor(() => expect(ask()).toBeInTheDocument())
    fireEvent.click(dismiss())
    expect(bars()).toHaveLength(0)
    first.unmount()

    const again = app([shotItem('i7')])
    const second = setup()
    await waitFor(() => expect(again.listGallery).toHaveBeenCalled())
    await settle()
    expect(ask()).toBeNull()
    second.unmount()

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000)
    app([shotItem('i8', 1), shotItem('i7', 15)])
    setup()
    await waitFor(() => expect(ask()).toBeInTheDocument())
  })

  it('那一条还没冒出来，就从「+」里选了刚截的图：之后不再问同一张', async () => {
    const bridge = app([])
    setup()
    await waitFor(() => expect(bridge.listGallery).toHaveBeenCalled())
    bridge.listGallery.mockResolvedValue({ items: [shotItem('i7', 2)], more: false })
    act(() => void addFiles('c1', [picture('Screenshot.jpg')]))
    fireEvent.click(document.querySelector('.composer-editor')!)
    await settle()
    expect(bridge.listGallery).toHaveBeenCalledTimes(2)
    expect(ask()).toBeNull()
  })

  it('回到 App 稍等一下看；点输入框也看（已经在打字时再点一下也算）', async () => {
    const bridge = app([])
    const now = Date.now()
    const later = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(now + ms)
    setup()
    await waitFor(() => expect(bridge.listGallery).toHaveBeenCalledTimes(1))
    bridge.listGallery.mockResolvedValue({ items: [shotItem('i7')], more: false })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(ask()).toBeInTheDocument())
    fireEvent.click(dismiss())

    later(10_000)
    bridge.listGallery.mockResolvedValue({ items: [shotItem('i8')], more: false })
    const box = document.querySelector<HTMLTextAreaElement>('.composer textarea')!
    fireEvent.focusIn(box)
    await waitFor(() => expect(ask()).toBeInTheDocument())
    fireEvent.click(dismiss())

    later(20_000)
    bridge.listGallery.mockResolvedValue({ items: [shotItem('i9')], more: false })
    fireEvent.click(box)
    await waitFor(() => expect(ask()).toBeInTheDocument())
  })

  it.each(['partial', 'denied'] as const)('相册权限是 %s：不看，也绝不为这个弹权限', async (access) => {
    const bridge = app([shotItem('i7')], { access })
    setup()
    await waitFor(() => expect(bridge.galleryAccess).toHaveBeenCalled())
    fireEvent.focusIn(document.querySelector('.composer textarea')!)
    await settle()
    expect(ask()).toBeNull()
    expect(bridge.listGallery).not.toHaveBeenCalled()
    expect(bridge.requestGalleryAccess).not.toHaveBeenCalled()
  })

  it('旧外壳（读相册文件不可靠）：不用', async () => {
    const bridge = app([shotItem('i7')], { readOffsets: false })
    setup()
    fireEvent.focusIn(document.querySelector('.composer textarea')!)
    await settle()
    expect(ask()).toBeNull()
    expect(bridge.galleryAccess).not.toHaveBeenCalled()
  })

  it('外壳还没回答就退出登录了：不再开始看相册', async () => {
    const bridge = app([shotItem('i7')])
    setup().unmount()
    await settle()
    expect(bridge.galleryAccess).not.toHaveBeenCalled()
  })

  it('读不出来：说一声，点一下再试', async () => {
    const bridge = app([shotItem('i7')])
    setup()
    await waitFor(() => expect(ask()).toBeInTheDocument())
    bridge.readGalleryFile.mockRejectedValueOnce(new Error('gone'))
    fireEvent.click(ask()!)
    fireEvent.click(await screen.findByRole('button', { name: '没能粘贴，点一下再试' }))
    await waitFor(() => expect(drafts()).toHaveLength(1))
  })
})
