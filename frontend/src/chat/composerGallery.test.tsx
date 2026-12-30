import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import type { ChatNativeBridge, GalleryItem, GallerySheetEvent, NativeInfo } from '../native/bridge'
import { resetGalleryForTests } from '../native/gallery'
import { resetGallerySheetForTests } from '../native/gallerySheet'
import { stubViewport } from '../test/media'
import { forgetAttachmentDrafts, useAttachmentDrafts } from './attachmentDrafts'
import type { MemberMap } from './names'

// 手机上输入框的「+」：安卓 App（新外壳）弹自己的相册面板；浏览器和旧外壳弹「照片和视频 / 拍照 / 文件」

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('../native/bridge', async (original) => ({
  ...(await original<typeof import('../native/bridge')>()),
  get native() {
    return shell.current
  },
  get isNativeApp() {
    return shell.current !== undefined
  },
}))

vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(() => new Promise(() => {})),
}))

const { Composer } = await import('./Composer')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Wang', avatarUrl: null }],
])
const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

const photo = (n: number, size = 3): GalleryItem => ({
  id: `i${n}`, kind: 'image', name: `IMG_${n}.jpg`, type: 'image/jpeg', size, width: 4000, height: 3000,
})
const video: GalleryItem = {
  id: 'v9', kind: 'video', name: 'VID_9.mp4', type: 'video/mp4', size: 200 * 1024 * 1024, width: 1920, height: 1080, durationMs: 65_000,
}

/** 新外壳：权限一开始是 access，要的时候变成 afterAsk */
function app(info: Partial<NativeInfo>, access: 'full' | 'denied' = 'full', afterAsk: 'full' | 'denied' = 'full') {
  let now = access
  const bridge = {
    getInfo: async () => ({ version: '9.9.9', versionCode: 90909, platform: 'android' as const, pushProvider: 'none' as const, dev: false, ...info }),
    setTheme: async () => {},
    galleryAccess: vi.fn(async () => ({ access: now, blocked: false })),
    requestGalleryAccess: vi.fn(async () => {
      now = afterAsk
      return { access: now, blocked: false }
    }),
    listGallery: vi.fn(async () => ({ items: [photo(1), photo(2), video], more: false })),
    galleryThumbnail: vi.fn(async () => ({ base64: 'AAAA' })),
    // 每个文件内容是 3 个字节 "abc"
    readGalleryFile: vi.fn(async ({ offset }: { offset: number }) => ({ base64: offset === 0 ? btoa('abc') : '' })),
  }
  shell.current = bridge
  return bridge
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="Message Wang" autoFocus={false} />
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(true)
  resetGalleryForTests()
  await resetGallerySheetForTests()
  // 上一个测试没传完的也停掉，不然一直占着排队的位置
  await forgetAttachmentDrafts()
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  shell.current = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const plus = () => screen.getByRole('button', { name: 'Add files' })
/** 选好就发：文件还在传，整条在「等上传的消息」里（传完自动发） */
const queuedDrafts = () => (useAttachmentDrafts.getState().queued.c1 ?? []).flatMap((q) => q.drafts)

/** 选好以后先到发图预览（像 WhatsApp）：写说明（给了的话），点发送 */
async function sendFromPreview(caption?: string) {
  const box = await screen.findByRole('textbox', { name: 'Add a caption…' })
  // 还没发
  expect(queuedDrafts()).toEqual([])
  if (caption !== undefined) fireEvent.change(box, { target: { value: caption } })
  const viewer = document.querySelector<HTMLElement>('.draft-photo-viewer')!
  fireEvent.click(within(viewer).getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(document.querySelector('.draft-photo-viewer')).toBeNull())
}

describe('plus button in a phone browser', () => {
  it('offers photos and videos (the system picker), camera and files', async () => {
    const clicked: HTMLInputElement[] = []
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      clicked.push(this)
    })
    setup()
    fireEvent.click(plus())
    const menu = await screen.findByRole('dialog', { name: 'Add files' })
    expect(within(menu).getByRole('button', { name: 'Camera' })).toBeInTheDocument()

    fireEvent.click(within(menu).getByRole('button', { name: 'Photos' }))
    expect(clicked.at(-1)).toHaveAttribute('accept', 'image/*,video/*')
    expect(clicked.at(-1)).toHaveAttribute('multiple')
    expect(clicked.at(-1)).not.toHaveAttribute('capture')
    expect(screen.queryByRole('dialog', { name: 'Add files' })).not.toBeInTheDocument()

    fireEvent.click(plus())
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Add files' })).getByRole('button', { name: 'Files' }))
    expect(clicked.at(-1)).not.toHaveAttribute('accept')
  })

  it('has no separate camera button: taking a photo is in the menu', async () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Take a photo or video' })).not.toBeInTheDocument()
    fireEvent.click(plus())
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Add files' })).getByRole('button', { name: 'Camera' }))
    // 在网页里开摄像头（拍照 / 按住录视频）
    expect(await screen.findByRole('dialog', { name: 'Take a photo or video' })).toBeInTheDocument()
  })

  it('picked photos go into the composer', async () => {
    setup()
    fireEvent.change(screen.getByLabelText('Photos and videos'), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } })
    expect(useAttachmentDrafts.getState().byConversation.c1?.map((d) => d.name)).toEqual(['a.jpg'])
  })

  it('an old Android shell without the gallery gets the same menu', async () => {
    const bridge = app({ nativeCamera: true })
    delete (bridge as Partial<typeof bridge>).listGallery
    setup()
    fireEvent.click(plus())
    expect(await screen.findByRole('dialog', { name: 'Add files' })).toBeInTheDocument()
  })
})

describe('gallery panel in the Android app', () => {
  it('asks for photo access first, then shows the photos', async () => {
    const bridge = app({ nativeCamera: true, gallery: true, readOffsets: true }, 'denied', 'full')
    setup()
    fireEvent.click(plus())
    const panel = await screen.findByRole('dialog', { name: 'Gallery' })
    fireEvent.click(await within(panel).findByRole('button', { name: 'Allow access to photos' }))
    expect(bridge.requestGalleryAccess).toHaveBeenCalled()
    expect(await within(panel).findByRole('button', { name: 'Photo IMG_1.jpg' })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Video 1:05 VID_9.mp4' })).toBeInTheDocument()
  })

  it('selects in order and sends them together', async () => {
    const bridge = app({ nativeCamera: true, gallery: true, readOffsets: true })
    setup()
    fireEvent.click(plus())
    const panel = await screen.findByRole('dialog', { name: 'Gallery' })
    const second = await within(panel).findByRole('button', { name: 'Photo IMG_2.jpg' })
    const first = within(panel).getByRole('button', { name: 'Photo IMG_1.jpg' })
    fireEvent.click(second)
    fireEvent.click(first)
    expect(second).toHaveAttribute('aria-pressed', 'true')
    expect(second).toHaveTextContent('1')
    expect(first).toHaveTextContent('2')
    expect(within(panel).getByText('2 selected')).toBeInTheDocument()

    // 再点一下取消
    fireEvent.click(first)
    expect(first).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(first)

    fireEvent.click(within(panel).getByRole('button', { name: 'Send 2' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Gallery' })).not.toBeInTheDocument())
    expect(bridge.readGalleryFile).toHaveBeenCalledWith({ id: 'i2', offset: 0, length: 512 * 1024 })
    await sendFromPreview()
    const drafts = queuedDrafts()
    expect(drafts.map((d) => [d.name, d.size])).toEqual([['IMG_2.jpg', 3], ['IMG_1.jpg', 3]])
  })

  it('refuses a video over 100 MB (read through the bridge) and says to use the paperclip', async () => {
    app({ nativeCamera: true, gallery: true, readOffsets: true })
    setup()
    fireEvent.click(plus())
    const panel = await screen.findByRole('dialog', { name: 'Gallery' })
    fireEvent.click(await within(panel).findByRole('button', { name: /VID_9/ }))
    expect(within(panel).getByRole('status')).toHaveTextContent('Too large')
    expect(within(panel).queryByRole('button', { name: /^Send/ })).not.toBeInTheDocument()
  })

  it('Files at the bottom opens the ordinary file picker', async () => {
    app({ nativeCamera: true, gallery: true, readOffsets: true })
    const clicked: HTMLInputElement[] = []
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      clicked.push(this)
    })
    setup()
    fireEvent.click(plus())
    const panel = await screen.findByRole('dialog', { name: 'Gallery' })
    fireEvent.click(within(panel).getByRole('button', { name: 'Files' }))
    expect(screen.queryByRole('dialog', { name: 'Gallery' })).not.toBeInTheDocument()
    expect(clicked.at(-1)).not.toHaveAttribute('accept')
  })
})

describe('native gallery sheet in the Android app (0.5.0+)', () => {
  /** 新外壳：面板是原生的。sheet() 给面板发事件（像外壳那样） */
  function nativeSheet() {
    const bridge = app({ nativeCamera: true, gallery: true, readOffsets: true, gallerySheet: true }) as ReturnType<typeof app> & Partial<ChatNativeBridge>
    let listener: ((event: GallerySheetEvent) => void) | undefined
    const removed = vi.fn()
    Object.assign(bridge, {
      openGallerySheet: vi.fn(async () => {}),
      gallerySheetProgress: vi.fn(async () => {}),
      gallerySheetDone: vi.fn(async () => {}),
      addListener: vi.fn((event: string, cb: (event: GallerySheetEvent) => void) => {
        if (event === 'gallerySheet') listener = cb
        return { remove: removed }
      }),
    })
    return { bridge, emit: (event: GallerySheetEvent) => listener?.(event), removed }
  }

  it('a shell that reads every chunk from the start (no readOffsets) gets the system picker menu, not either gallery panel', async () => {
    const { bridge } = nativeSheet()
    Object.assign(bridge, { getInfo: vi.fn(async () => ({ version: '0.8.0', platform: 'android', push: 'none', dev: false,
      nativeCamera: true, gallery: true, gallerySheet: true, readToEnd: true })) })
    setup()
    fireEvent.click(plus())
    expect(await screen.findByRole('button', { name: 'Photos' })).toBeInTheDocument()
    expect(bridge.openGallerySheet).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Gallery' })).not.toBeInTheDocument()
  })

  it('opens the native sheet with the limits instead of the web panel', async () => {
    const { bridge } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    expect(bridge.openGallerySheet).toHaveBeenCalledWith(expect.objectContaining({
      room: 10, maxFileBytes: 100 * 1024 * 1024, maxVideoBytes: 100 * 1024 * 1024, lang: 'en',
    }))
    expect(vi.mocked(bridge.openGallerySheet!).mock.calls[0][0].bigVideoTypes).toEqual([])
    expect(screen.queryByRole('dialog', { name: 'Gallery' })).not.toBeInTheDocument()
  })

  it('0.6.0 shell: big items go up from the shell instead of being read into the page (up to 2 GB)', async () => {
    const { bridge, emit } = nativeSheet()
    const uploadFile = vi.fn(() => new Promise(() => {}))
    Object.assign(bridge, {
      getInfo: async () => ({ version: '0.6.0', versionCode: 600, platform: 'android' as const, pushProvider: 'none' as const,
        dev: false, nativeCamera: true, gallery: true, readOffsets: true, gallerySheet: true, nativeUpload: true }),
      uploadFile,
      cancelUpload: vi.fn(async () => {}),
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: '0b6f3f5e-8f0a-4c1e-9d55-2f3c1a7b9e10', size: 1, received: 0 }), { status: 201 })))
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    expect(bridge.openGallerySheet).toHaveBeenCalledWith(expect.objectContaining({
      maxFileBytes: 2 * 1024 * 1024 * 1024, maxVideoBytes: 2 * 1024 * 1024 * 1024,
    }))
    const big = { ...video, size: 1500 * 1024 * 1024 }
    emit({ action: 'send', items: [big, photo(1)] })
    await waitFor(() => expect(bridge.gallerySheetDone).toHaveBeenCalledWith({}))
    // 大视频不读进网页，只读了小照片
    expect(bridge.readGalleryFile).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'v9' }))
    expect(bridge.readGalleryFile).toHaveBeenCalledWith(expect.objectContaining({ id: 'i1' }))
    // 大视频没有本地预览，预览里只有照片，发的时候一起发
    await sendFromPreview()
    const drafts = queuedDrafts()
    expect(drafts.map((d) => [d.name, d.size])).toEqual([['VID_9.mp4', 1500 * 1024 * 1024], ['IMG_1.jpg', 3]])
    await waitFor(() => expect(uploadFile).toHaveBeenCalledWith({
      source: 'gallery', id: 'v9', uploadId: '0b6f3f5e-8f0a-4c1e-9d55-2f3c1a7b9e10', size: 1500 * 1024 * 1024,
    }))
    vi.unstubAllGlobals()
  })

  it('reads what was picked in the sheet, closes it and opens the send preview, where a caption belongs to the photo shown', async () => {
    const { bridge, emit } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    emit({ action: 'send', items: [photo(2), photo(1)] })
    await waitFor(() => expect(bridge.gallerySheetDone).toHaveBeenCalledWith({}))
    expect(bridge.gallerySheetProgress).toHaveBeenCalledWith({ fraction: 1 })
    // 预览先看第一张，下面一排缩略图能换着看
    const bar = () => document.querySelector<HTMLElement>('.viewer-bar')!
    await waitFor(() => expect(within(bar()).getByRole('button', { name: 'Remove IMG_2.jpg' })).toBeInTheDocument())
    fireEvent.click(within(document.querySelector<HTMLElement>('.send-preview')!).getByRole('button', { name: 'View IMG_1.jpg' }))
    await waitFor(() => expect(within(bar()).getByRole('button', { name: 'Remove IMG_1.jpg' })).toBeInTheDocument())
    await sendFromPreview('Which one is better?')
    // 说明写在第二张上：第一张自己一条，第二张带着说明一条
    expect((useAttachmentDrafts.getState().queued.c1 ?? []).map((q) => [q.text, q.drafts.map((d) => d.name)]))
      .toEqual([['', ['IMG_2.jpg']], ['Which one is better?', ['IMG_1.jpg']]])
  })

  it('two captions survive closing the preview: sending from the composer still sends each photo with its own words', async () => {
    const { bridge, emit } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    emit({ action: 'send', items: [photo(2), photo(1)] })
    const box = await screen.findByRole('textbox', { name: 'Add a caption…' })
    fireEvent.change(box, { target: { value: 'two' } })
    const viewer = within(document.querySelector<HTMLElement>('.draft-photo-viewer')!)
    fireEvent.click(viewer.getByRole('button', { name: 'View IMG_1.jpg' }))
    await waitFor(() => expect(box).toHaveValue(''))
    fireEvent.change(box, { target: { value: 'one' } })
    fireEvent.click(viewer.getByRole('button', { name: 'Close' }))
    expect(document.querySelector('.composer textarea')).toHaveValue('two\none')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect((useAttachmentDrafts.getState().queued.c1 ?? []).map((q) => [q.text, q.drafts.map((d) => d.name)]))
      .toEqual([['two', ['IMG_2.jpg']], ['one', ['IMG_1.jpg']]])
  })

  it('closing the send preview keeps the photos and the caption in the composer; removing all closes it', async () => {
    const { bridge, emit } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    emit({ action: 'send', items: [photo(2), photo(1)] })
    const box = await screen.findByRole('textbox', { name: 'Add a caption…' })
    fireEvent.change(box, { target: { value: 'draft' } })
    const viewer = document.querySelector<HTMLElement>('.draft-photo-viewer')!
    fireEvent.click(within(viewer).getByRole('button', { name: 'Remove IMG_2.jpg' }))
    expect(await within(viewer).findByRole('button', { name: 'Remove IMG_1.jpg' })).toBeInTheDocument()
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(document.querySelector('.draft-photo-viewer')).toBeNull())
    expect(queuedDrafts()).toEqual([])
    expect((useAttachmentDrafts.getState().byConversation.c1 ?? []).map((d) => d.name)).toEqual(['IMG_1.jpg'])
    expect(document.querySelector('.composer textarea')).toHaveValue('draft')
  })

  it('asks the shell for tap-to-preview', async () => {
    const { bridge } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalledWith(expect.objectContaining({ preview: true })))
  })

  it('0.11.0 camera: a video message recorded in the app is sent as a video message, not put in the composer', async () => {
    const { bridge, emit } = nativeSheet()
    const { uploadFile } = await import('../api/files')
    vi.mocked(uploadFile).mockClear()
    setup()
    fireEvent.click(plus())
    // 告诉外壳网页能收视频消息：相机里才有「视频消息」模式
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalledWith(expect.objectContaining({ roundNotes: true })))
    const round: GalleryItem = { id: 'r1', kind: 'video', name: 'VID_1.mp4', type: 'video/mp4', size: 3, width: 480, height: 480,
      durationMs: 4200, round: true }
    emit({ action: 'send', items: [round] })
    await waitFor(() => expect(bridge.gallerySheetDone).toHaveBeenCalledWith({}))
    // 带时长上传（服务器据此当视频消息），不进发图预览
    await waitFor(() => expect(uploadFile).toHaveBeenCalled())
    const args = vi.mocked(uploadFile).mock.calls[0] as unknown[]
    expect((args[1] as File).name).toBe('VID_1.mp4')
    expect(args[5]).toBe(4200)
    expect(document.querySelector('.send-preview')).toBeNull()
    expect(queuedDrafts()).toEqual([])
  })

  it('tapping a photo (preview) puts the picks in the composer without sending and opens that photo, with Edit and Send', async () => {
    const { bridge, emit } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    emit({ action: 'send', items: [photo(2), photo(1)], preview: 'i1' })
    await waitFor(() => expect(bridge.gallerySheetDone).toHaveBeenCalledWith({}))
    // 没发：还在输入框里
    expect(queuedDrafts()).toEqual([])
    expect((useAttachmentDrafts.getState().byConversation.c1 ?? []).map((d) => d.name)).toEqual(['IMG_2.jpg', 'IMG_1.jpg'])
    // 开的是点的那张
    await waitFor(() => expect(within(document.querySelector<HTMLElement>('.viewer-bar')!).getByRole('button', { name: 'Remove IMG_1.jpg' })).toBeInTheDocument())
    const viewer = document.querySelector<HTMLElement>('.draft-photo-viewer')!
    fireEvent.click(within(viewer).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(queuedDrafts().map((d) => d.name)).toEqual(['IMG_2.jpg', 'IMG_1.jpg']))
    expect(document.querySelector('.draft-photo-viewer')).toBeNull()
  })

  it('a file that cannot be read keeps the sheet open with a notice', async () => {
    const { bridge, emit } = nativeSheet()
    bridge.readGalleryFile.mockRejectedValueOnce(new Error('gone'))
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    emit({ action: 'send', items: [photo(1)] })
    await waitFor(() => expect(bridge.gallerySheetDone).toHaveBeenCalledWith({ error: 'read_failed' }))
    expect(useAttachmentDrafts.getState().byConversation.c1 ?? []).toEqual([])
  })

  it('a too large file from Files is left out and the composer says why', async () => {
    const { bridge, emit } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    const big = { id: 'p1', kind: 'file' as const, name: 'big.zip', type: 'application/zip', size: 101 * 1024 * 1024, width: 0, height: 0 }
    emit({ action: 'send', items: [big, { ...photo(3), id: 'p2' }] })
    await waitFor(() => expect(bridge.gallerySheetDone).toHaveBeenCalledWith({}))
    expect(bridge.readGalleryFile).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }))
    expect(await screen.findByText(/Use the paperclip for bigger files/)).toBeInTheDocument()
    await sendFromPreview()
    expect(queuedDrafts().map((d) => d.name)).toEqual(['IMG_3.jpg'])
  })

  it('0.14.0 sheet: asks for the New row only when the server can edit files; tapping one asks for its name', async () => {
    const { bridge, emit } = nativeSheet()
    const first = setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenLastCalledWith(expect.objectContaining({ newFiles: false })))
    first.unmount()
    await resetGallerySheetForTests()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://office.example' }), { headers: { 'Content-Type': 'application/json' } })))
    setup()
    await act(async () => {})
    await waitFor(() => {
      fireEvent.click(plus())
      expect(bridge.openGallerySheet).toHaveBeenLastCalledWith(expect.objectContaining({ newFiles: true }))
    })
    act(() => emit({ action: 'create', kind: 'docx' }))
    act(() => emit({ action: 'closed' }))
    const dialog = (await screen.findByText('New document')).closest('dialog')!
    expect(within(dialog).getByLabelText<HTMLInputElement>('File name').value).toMatch(/^Document /)
  })

  it('stops listening once the sheet is closed', async () => {
    const { bridge, emit, removed } = nativeSheet()
    setup()
    fireEvent.click(plus())
    await waitFor(() => expect(bridge.openGallerySheet).toHaveBeenCalled())
    emit({ action: 'closed' })
    await waitFor(() => expect(removed).toHaveBeenCalled())
  })

  it('falls back to the web panel when the sheet cannot open', async () => {
    const { bridge } = nativeSheet()
    vi.mocked(bridge.openGallerySheet!).mockRejectedValueOnce(new Error('no activity'))
    setup()
    fireEvent.click(plus())
    expect(await screen.findByRole('dialog', { name: 'Gallery' })).toBeInTheDocument()
  })
})

describe('a picture edited in the viewer (phone)', () => {
  it('lands in the composer as a reply and opens the send preview with the quote', async () => {
    const { sendEditedImage } = await import('./mediaSource')
    setup()
    const message = { id: 'm1', conversationId: 'c1', seq: 3, senderId: 'u2', body: 'look', attachments: [] } as unknown as Message
    act(() => {
      sendEditedImage({ conversationId: 'c1', messageId: 'm1', seq: 3, senderId: 'u2', createdAt: '2026-12-15T09:00:00Z', message }, new File(['x'], 'shot.png', { type: 'image/png' }))
    })
    expect(await screen.findByRole('textbox', { name: 'Add a caption…' })).toBeInTheDocument()
    const preview = document.querySelector<HTMLElement>('.send-preview')!
    expect(within(preview).getByText('look')).toBeInTheDocument()
    await sendFromPreview('fixed it')
    expect(queuedDrafts().map((d) => d.name)).toEqual(['shot.png'])
    expect(useAttachmentDrafts.getState().queued.c1?.[0].replyTo?.id).toBe('m1')
  })
})
