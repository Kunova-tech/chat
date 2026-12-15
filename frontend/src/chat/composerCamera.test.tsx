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

// 安卓 App 里拍照、录像：手机上在「+」菜单里一步到位（新外壳走系统相机）；旧外壳只给在网页里拍照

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

/** 手机上点「+」，返回弹出的菜单 */
const openPlus = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Add files' }))
  return screen.findByRole('dialog', { name: 'Add files' })
}

describe('camera in the Android app', () => {
  it('a shell with the system camera: the plus menu takes photos and records videos in one step, no second menu', async () => {
    app({ nativeCamera: true })
    const clicked: HTMLInputElement[] = []
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      clicked.push(this)
    })
    setup()
    // 等外壳信息读到（「录像」的 input 画出来了）
    await waitFor(() => expect(screen.getByLabelText('Record a video')).toBeInTheDocument())
    // 手机上不再单放相机按钮
    expect(screen.queryByRole('button', { name: 'Take a photo or video' })).not.toBeInTheDocument()

    let menu = await openPlus()
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Photos', 'Camera', 'Video', 'Files'])
    fireEvent.click(within(menu).getByRole('button', { name: 'Video' }))
    expect(clicked.at(-1)).toHaveAttribute('accept', 'video/*')
    expect(clicked.at(-1)).toHaveAttribute('capture', 'environment')
    expect(screen.queryByRole('dialog', { name: 'Add files' })).not.toBeInTheDocument()

    menu = await openPlus()
    fireEvent.click(within(menu).getByRole('button', { name: 'Camera' }))
    expect(clicked.at(-1)).toHaveAttribute('accept', 'image/*')
    expect(clicked.at(-1)).toHaveAttribute('capture', 'environment')
    // 不再弹第二层「拍照 / 录像 / 从相册选」，也不在网页里开摄像头
    expect(screen.queryByRole('dialog', { name: 'Take a photo or video' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Take a photo' })).not.toBeInTheDocument()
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

  it('an older shell has no "Record a video" and takes photos in the page', async () => {
    app({})
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] }) as unknown as MediaStream)
    vi.stubGlobal('isSecureContext', true)
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, enumerateDevices: async () => [] } })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    setup()
    const menu = await openPlus()
    expect(within(menu).queryByRole('button', { name: 'Video' })).not.toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('button', { name: 'Camera' }))
    const dialog = await screen.findByRole('dialog', { name: 'Take a photo' })
    expect(within(dialog).getByText(/record it with your phone’s camera first, then pick it with the paperclip/)).toBeInTheDocument()
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false })))
  })

  it('0.8.2 shell: no camera button, photo and video are the first cells of the gallery sheet', async () => {
    app({ nativeCamera: true, gallery: true, gallerySheet: true, sheetCamera: true, readOffsets: true })
    Object.assign(shell.current!, { openGallerySheet: vi.fn(), readGalleryFile: vi.fn(), gallerySheetDone: vi.fn() })
    setup()
    await waitFor(() => expect(screen.getByLabelText('Record a video')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Take a photo or video' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add files' })).toBeInTheDocument()
  })

  it('0.8.1 shell (gallery reads broken, so no sheet): recording is in the plus menu, no camera button', async () => {
    app({ nativeCamera: true, gallery: true, gallerySheet: true, sheetCamera: true })
    Object.assign(shell.current!, { openGallerySheet: vi.fn(), readGalleryFile: vi.fn(), gallerySheetDone: vi.fn() })
    setup()
    await waitFor(() => expect(screen.getByLabelText('Record a video')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Take a photo or video' })).not.toBeInTheDocument()
    const menu = await openPlus()
    expect(within(menu).getByRole('button', { name: 'Video' })).toBeInTheDocument()
  })

  it('on a tablet the camera button offers photo and video only (picking is in the paperclip)', async () => {
    stubViewport(false)
    app({ nativeCamera: true })
    setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Take a photo or video' }))
    const sheet = await screen.findByRole('dialog', { name: 'Take a photo or video' })
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['Take a photo', 'Record a video'])
  })
})

describe('Video messages in the composer (phone, in the browser)', () => {
  const canRecord = () => {
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('MediaRecorder', Object.assign(class {}, { isTypeSupported: () => true }))
    Object.defineProperty(HTMLCanvasElement.prototype, 'captureStream', { configurable: true, value: () => ({}) })
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(() => {}))
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, enumerateDevices: async () => [] } })
  }
  afterEach(() => {
    delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream
    localStorage.removeItem('chat.micMode')
  })

  it('a tap on the mic switches to the video camera and back, and the phone remembers it', async () => {
    canRecord()
    const { unmount } = setup()
    const mic = await screen.findByRole('button', { name: 'Hold to talk' })
    fireEvent.pointerDown(mic, { button: 0, clientX: 300, clientY: 700 })
    fireEvent.pointerUp(mic, { clientX: 300, clientY: 700 })
    expect(await screen.findByRole('button', { name: 'Hold to record a video message' })).toBeInTheDocument()
    expect(screen.getByText('Hold to record a video message (tap again for voice)')).toBeInTheDocument()
    expect(localStorage.getItem('chat.micMode')).toBe('round')
    unmount()

    // 下次打开还是摄像机
    setup()
    const camera = await screen.findByRole('button', { name: 'Hold to record a video message' })
    fireEvent.pointerDown(camera, { button: 0, clientX: 300, clientY: 700 })
    fireEvent.pointerUp(camera, { clientX: 300, clientY: 700 })
    expect(await screen.findByRole('button', { name: 'Hold to talk' })).toBeInTheDocument()
    expect(localStorage.getItem('chat.micMode')).toBe('voice')
  })

  it('there is no video camera where it cannot record (no canvas recording)', async () => {
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('MediaRecorder', Object.assign(class {}, { isTypeSupported: () => true }))
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(() => new Promise(() => {})), enumerateDevices: async () => [] } })
    setup()
    const mic = await screen.findByRole('button', { name: 'Hold to talk' })
    fireEvent.pointerDown(mic, { button: 0, clientX: 300, clientY: 700 })
    fireEvent.pointerUp(mic, { clientX: 300, clientY: 700 })
    expect(await screen.findByText(/Hold the microphone to record/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hold to record a video message' })).not.toBeInTheDocument()
  })
})
