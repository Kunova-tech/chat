import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { addFiles, useAttachmentDrafts } from './attachmentDrafts'
import { Composer } from './Composer'
import { useEditDraft } from './editDraft'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { send } from './sync'
import { textDrafts } from './textDrafts'

// 照片还没发：点开整屏看，能放大看细节（滚轮、双击、双指），编辑还在

vi.mock('./sync', () => ({ send: vi.fn(), edit: vi.fn(async () => {}) }))
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(async (_c: string, file: File) => ({
    id: `id-${file.name}`, fileName: file.name, mimeType: file.type, size: file.size,
    width: null, height: null, image: true, thumbnail: false,
  })),
}))
// jsdom 画不了画布：编辑器换成一个只写文件名的弹窗
vi.mock('../snip/ImageEditor', () => ({
  ImageEditor: ({ file }: { file: File }) => <dialog open aria-label="Image editor">{file.name}</dialog>,
}))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Wang', avatarUrl: null }],
])
const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="Message Wang" autoFocus={false} />
    </QueryClientProvider>,
  )
}

const image = (name: string, type = 'image/png') => new File([new Uint8Array(8)], name, { type })
const viewer = () => screen.getByRole('dialog', { name: 'Photos and videos' })
const stage = () => screen.getByTestId('viewer-stage')
const shown = (name: string) => within(viewer()).getByRole('img', { name })

/** 鼠标点一下舞台（按下、松开） */
function click(x: number, y: number) {
  fireEvent.pointerDown(stage(), { pointerId: 1, clientX: x, clientY: y, button: 0, pointerType: 'mouse' })
  fireEvent.pointerUp(stage(), { pointerId: 1, clientX: x, clientY: y, button: 0, pointerType: 'mouse' })
}

beforeEach(async () => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  await i18n.changeLanguage('en')
  vi.clearAllMocks()
  let n = 0
  URL.createObjectURL = vi.fn(() => `blob:photo-${++n}`)
  URL.revokeObjectURL = vi.fn()
  useAttachmentDrafts.setState({ byConversation: {} })
  useEditDraft.setState({ byConversation: {} })
  useReplyDraft.setState({ byConversation: {} })
  textDrafts.set('c1', '')
})

describe('a photo waiting to be sent, on a computer', () => {
  beforeEach(() => stubViewport(false))

  it('clicking the picture in the box opens it full screen from the local copy; the wheel and a double-click zoom in', () => {
    setup()
    act(() => void addFiles('c1', [image('a.png')]))
    fireEvent.click(screen.getByRole('button', { name: 'View a.png' }))
    expect(shown('a.png')).toHaveAttribute('src', 'blob:photo-1')
    // 没发出去的照片不能下载，顶栏是「编辑」
    expect(within(viewer()).queryByRole('link', { name: 'Download' })).not.toBeInTheDocument()
    expect(within(viewer()).getByRole('button', { name: 'Edit a.png' })).toBeInTheDocument()

    // 滚轮往上：放大；Ctrl+滚轮（触控板捏合）不让浏览器缩放整页
    fireEvent.wheel(stage(), { deltaY: -300, clientX: 200, clientY: 200 })
    expect(shown('a.png').style.transform).toContain('scale(')
    expect(viewer()).toHaveClass('is-zoomed')
    expect(fireEvent.wheel(stage(), { deltaY: -20, ctrlKey: true, clientX: 200, clientY: 200 })).toBe(false)
    // 往回滚到底：回到原样
    fireEvent.wheel(stage(), { deltaY: 3000, clientX: 200, clientY: 200 })
    expect(shown('a.png').style.transform).toBe('')

    // 双击放大，再双击还原
    click(150, 150)
    click(152, 151)
    expect(shown('a.png').style.transform).toContain('scale(2.5)')
    click(150, 150)
    click(150, 150)
    expect(shown('a.png').style.transform).toBe('')

    // 没有新建本地地址：看图用的就是草稿那一个
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('pages between photos in the box and on the cards; Esc closes and the photos are still there to send', async () => {
    setup()
    // png 夹在字中间，svg 是上面的卡片
    act(() => void addFiles('c1', [image('a.png'), image('logo.svg', 'image/svg+xml')]))
    fireEvent.click(screen.getByRole('button', { name: 'View logo.svg' }))
    expect(within(viewer()).getByRole('status')).toHaveTextContent('1 / 2')
    expect(shown('logo.svg')).toHaveAttribute('src', 'blob:photo-2')
    // svg 编辑不了：没有「编辑」
    expect(within(viewer()).queryByRole('button', { name: 'Edit logo.svg' })).not.toBeInTheDocument()
    fireEvent.keyDown(viewer(), { key: 'ArrowRight' })
    await waitFor(() => expect(within(viewer()).getByRole('status')).toHaveTextContent('2 / 2'))
    expect(shown('a.png')).toHaveAttribute('src', 'blob:photo-1')

    fireEvent(viewer(), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog', { name: 'Photos and videos' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'View a.png' })).toBeInTheDocument()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({
      attachments: expect.arrayContaining([expect.objectContaining({ id: 'id-a.png' }), expect.objectContaining({ id: 'id-logo.svg' })]),
    }))
  })

  it('the pencil on the picture still opens the editor directly', async () => {
    setup()
    act(() => void addFiles('c1', [image('a.png')]))
    fireEvent.click(screen.getByRole('button', { name: 'Edit a.png' }))
    expect(await screen.findByRole('dialog', { name: 'Image editor' })).toHaveTextContent('a.png')
  })

  it('removing a photo while it is open closes the viewer and frees the preview', () => {
    setup()
    act(() => void addFiles('c1', [image('a.png')]))
    fireEvent.click(screen.getByRole('button', { name: 'View a.png' }))
    act(() => useAttachmentDrafts.setState({ byConversation: { c1: [] } }))
    expect(screen.queryByRole('dialog', { name: 'Photos and videos' })).not.toBeInTheDocument()
  })
})

describe('a photo waiting to be sent, on a phone', () => {
  beforeEach(() => stubViewport(true))

  it('tapping the photo opens it full screen; pinch zooms; Edit in the top bar opens the editor', async () => {
    setup()
    act(() => void addFiles('c1', [image('a.png'), image('b.jpg', 'image/jpeg')]))
    const row = screen.getByRole('list', { name: '2 photos' })
    fireEvent.click(within(row).getByRole('button', { name: 'View b.jpg' }))
    expect(within(viewer()).getByRole('status')).toHaveTextContent('2 / 2')
    expect(shown('b.jpg')).toHaveAttribute('src', 'blob:photo-2')

    // 双指张开：放大，不翻页
    const s = stage()
    fireEvent.pointerDown(s, { pointerId: 1, clientX: 180, clientY: 300, pointerType: 'touch' })
    fireEvent.pointerDown(s, { pointerId: 2, clientX: 220, clientY: 300, pointerType: 'touch' })
    fireEvent.pointerMove(s, { pointerId: 1, clientX: 80, clientY: 300, pointerType: 'touch' })
    fireEvent.pointerMove(s, { pointerId: 2, clientX: 320, clientY: 300, pointerType: 'touch' })
    expect(shown('b.jpg').style.transform).toContain('scale(')
    fireEvent.pointerUp(s, { pointerId: 1, clientX: 80, clientY: 300, pointerType: 'touch' })
    fireEvent.pointerUp(s, { pointerId: 2, clientX: 320, clientY: 300, pointerType: 'touch' })
    expect(within(viewer()).getByRole('status')).toHaveTextContent('2 / 2')

    // 编辑：看图关掉，编辑器打开的是这一张
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Edit b.jpg' }))
    expect(screen.queryByRole('dialog', { name: 'Photos and videos' })).not.toBeInTheDocument()
    expect(await screen.findByRole('dialog', { name: 'Image editor' })).toHaveTextContent('b.jpg')
  })

  it('the × in the top bar closes it and the photo stays in the row', () => {
    setup()
    act(() => void addFiles('c1', [image('a.png')]))
    fireEvent.click(screen.getByRole('button', { name: 'View a.png' }))
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Photos and videos' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: '1 photo' })).getByRole('button', { name: 'View a.png' })).toBeInTheDocument()
  })
})
