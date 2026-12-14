import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import type { ChatNativeBridge, NativeInfo } from '../native/bridge'
import { stubViewport } from '../test/media'
import { useAttachmentDrafts } from './attachmentDrafts'
import type { MemberMap } from './names'

// 输入框的相机按钮在安卓 App 里：新外壳弹「拍照 / 录像 / 从相册选」走系统相机；旧外壳只给在网页里拍照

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

function app(info: Partial<NativeInfo>) {
  shell.current = {
    getInfo: async () => ({ version: '9.9.9', versionCode: 90909, platform: 'android', pushProvider: 'none', dev: false, ...info }),
    setTheme: async () => {},
  }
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

/** 不真的分配那么多内存：只改 size */
const sized = (name: string, type: string, size: number) => {
  const file = new File(['x'], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(true)
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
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

describe('camera button in the Android app', () => {
  it('a shell with the system camera offers photo, video and gallery, each through its own file input', async () => {
    app({ nativeCamera: true })
    const clicked: HTMLInputElement[] = []
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      clicked.push(this)
    })
    setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Take a photo or video' }))
    const sheet = await screen.findByRole('dialog', { name: 'Take a photo or video' })

    fireEvent.click(within(sheet).getByRole('button', { name: 'Record a video' }))
    expect(clicked.at(-1)).toHaveAttribute('accept', 'video/*')
    expect(clicked.at(-1)).toHaveAttribute('capture', 'environment')
    expect(screen.queryByRole('dialog', { name: 'Take a photo or video' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Take a photo or video' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Take a photo or video' })).getByRole('button', { name: 'Take a photo' }))
    expect(clicked.at(-1)).toHaveAttribute('accept', 'image/*')
    expect(clicked.at(-1)).toHaveAttribute('capture', 'environment')

    fireEvent.click(screen.getByRole('button', { name: 'Take a photo or video' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Take a photo or video' })).getByRole('button', { name: 'Choose from gallery' }))
    expect(clicked.at(-1)).toHaveAttribute('accept', 'image/*,video/*')
    expect(clicked.at(-1)).not.toHaveAttribute('capture')
    // 不在网页里开摄像头
    expect(screen.queryByRole('button', { name: /Take photo \(hold/ })).not.toBeInTheDocument()
  })

  it('a recorded video goes into the attachments; one over 2 GB says the original is in the gallery', async () => {
    app({ nativeCamera: true })
    setup()
    await waitFor(() => expect(screen.getByLabelText('Record a video')).toBeInTheDocument())
    const video = screen.getByLabelText('Record a video')

    fireEvent.change(video, { target: { files: [sized('VID_20261209_101500.mp4', 'video/mp4', 60 * 1024 * 1024)] } })
    expect(useAttachmentDrafts.getState().byConversation.c1?.map((d) => d.name)).toEqual(['VID_20261209_101500.mp4'])

    fireEvent.change(video, { target: { files: [sized('VID_20261209_102000.mp4', 'video/mp4', 2 * 1024 * 1024 * 1024 + 1)] } })
    expect(await screen.findByText(/The original is saved in the Chat folder of your gallery/)).toBeInTheDocument()
    expect(useAttachmentDrafts.getState().byConversation.c1).toHaveLength(1)
  })

  it('an older shell only takes photos in the page and says how to send a video', async () => {
    app({})
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }) as unknown as MediaStream)
    vi.stubGlobal('isSecureContext', true)
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, enumerateDevices: async () => [] } })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Take a photo or video' }))
    const dialog = await screen.findByRole('dialog', { name: 'Take a photo' })
    expect(within(dialog).getByText(/record it with your phone’s camera first, then pick it with the paperclip/)).toBeInTheDocument()
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false })))
    expect(screen.queryByLabelText('Record a video')).not.toBeInTheDocument()
  })

  it('0.8.2 shell: no camera button, photo and video are the first cells of the gallery sheet', async () => {
    app({ nativeCamera: true, gallery: true, gallerySheet: true, sheetCamera: true, readOffsets: true })
    Object.assign(shell.current!, { openGallerySheet: vi.fn(), readGalleryFile: vi.fn(), gallerySheetDone: vi.fn() })
    setup()
    // 等外壳信息读到（「+」一直在）
    await waitFor(() => expect(screen.getByLabelText('Record a video')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Take a photo or video' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add files' })).toBeInTheDocument()
  })

  it('0.8.1 shell (gallery reads broken, so no sheet): keeps the camera button for recording video', async () => {
    app({ nativeCamera: true, gallery: true, gallerySheet: true, sheetCamera: true })
    Object.assign(shell.current!, { openGallerySheet: vi.fn(), readGalleryFile: vi.fn(), gallerySheetDone: vi.fn() })
    setup()
    expect(await screen.findByRole('button', { name: 'Take a photo or video' })).toBeInTheDocument()
  })

  it('a shell that says sheetCamera but cannot open the native sheet keeps the button', async () => {
    app({ nativeCamera: true, gallery: true, gallerySheet: true, sheetCamera: true })
    setup()
    expect(await screen.findByRole('button', { name: 'Take a photo or video' })).toBeInTheDocument()
  })
})
