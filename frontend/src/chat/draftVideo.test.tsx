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

// 选了视频还没发：输入框上面有第一帧的封面，点了先在本机看一遍

vi.mock('./sync', () => ({ send: vi.fn(), edit: vi.fn(async () => {}) }))
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(async (_c: string, file: File) => ({
    id: `id-${file.name}`, fileName: file.name, mimeType: file.type, size: file.size,
    width: null, height: null, image: false, thumbnail: false,
  })),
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

const mp4 = (name: string) => new File([new Uint8Array(8)], name, { type: 'video/mp4' })

/** jsdom 不解码视频：手动告诉封面「读到时长了」 */
function loadMetadata(video: HTMLVideoElement, seconds: number) {
  Object.defineProperty(video, 'duration', { configurable: true, value: seconds })
  fireEvent.loadedMetadata(video)
}

beforeEach(async () => {
  // jsdom 没有 showModal：补一个
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  await i18n.changeLanguage('en')
  vi.clearAllMocks()
  let n = 0
  URL.createObjectURL = vi.fn(() => `blob:video-${++n}`)
  URL.revokeObjectURL = vi.fn()
  useAttachmentDrafts.setState({ byConversation: {} })
  useEditDraft.setState({ byConversation: {} })
  useReplyDraft.setState({ byConversation: {} })
  textDrafts.set('c1', '')
})

describe('a video waiting to be sent, on a computer', () => {
  beforeEach(() => stubViewport(false))

  it('shows the first frame with the length, and plays in a preview before sending', async () => {
    setup()
    act(() => void addFiles('c1', [mp4('clip.mp4')]))
    const open = screen.getByRole('button', { name: 'Preview video: clip.mp4' })
    const cover = open.querySelector('video')!
    expect(cover).toHaveAttribute('src', 'blob:video-1#t=0.1')
    expect(cover.muted).toBe(true)
    loadMetadata(cover, 42)
    expect(await screen.findByText(/· 0:42$/)).toBeInTheDocument()

    fireEvent.click(open)
    const preview = screen.getByRole('dialog', { name: 'Video: clip.mp4' })
    const player = within(preview).getByLabelText('Video: clip.mp4') as HTMLVideoElement
    expect(player.tagName).toBe('VIDEO')
    expect(player).toHaveAttribute('src', 'blob:video-1')
    expect(player.controls).toBe(true)

    // × 关掉，草稿还在
    fireEvent.click(within(preview).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Video: clip.mp4' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Preview video: clip.mp4' })).toBeInTheDocument()

    // Esc 也能关
    fireEvent.click(screen.getByRole('button', { name: 'Preview video: clip.mp4' }))
    fireEvent(screen.getByRole('dialog', { name: 'Video: clip.mp4' }), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog', { name: 'Video: clip.mp4' })).not.toBeInTheDocument()

    // 发出去照常
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({
      attachments: [expect.objectContaining({ id: 'id-clip.mp4' })],
    }))
    expect(screen.queryByRole('button', { name: 'Preview video: clip.mp4' })).not.toBeInTheDocument()
  })

  it('removing the video frees its preview', () => {
    setup()
    act(() => void addFiles('c1', [mp4('clip.mp4')]))
    fireEvent.click(screen.getByRole('button', { name: 'Remove clip.mp4' }))
    expect(screen.queryByRole('button', { name: 'Preview video: clip.mp4' })).not.toBeInTheDocument()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video-1')
  })
})

describe('a video waiting to be sent, on a phone', () => {
  beforeEach(() => stubViewport(true))

  it('sits in the row with the photos, shows its length and opens a preview', async () => {
    setup()
    act(() => void addFiles('c1', [new File([new Uint8Array(8)], 'a.png', { type: 'image/png' }), mp4('clip.mp4')]))
    const row = screen.getByRole('list', { name: '2 photos' })
    expect(screen.queryByRole('list', { name: /files/ })).not.toBeInTheDocument()

    const open = within(row).getByRole('button', { name: 'Preview video: clip.mp4' })
    loadMetadata(open.querySelector('video')!, 65)
    expect(await within(open).findByText('1:05')).toBeInTheDocument()

    fireEvent.click(open)
    expect(screen.getByRole('dialog', { name: 'Video: clip.mp4' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Video: clip.mp4' })).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Video: clip.mp4' })).not.toBeInTheDocument()

    fireEvent.click(within(row).getByRole('button', { name: 'Remove clip.mp4' }))
    expect(screen.getByRole('list', { name: '1 photo' })).toBeInTheDocument()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video-2')
  })

  it('a video with no local copy (still in the Android app) stays a file card', () => {
    act(() => {
      useAttachmentDrafts.setState({ byConversation: { c1: [{
        key: 'k1', name: 'VID_9.mp4', type: 'video/mp4', size: 8, progress: 0, status: 'uploading', previewUrl: null,
      }] } })
    })
    setup()
    expect(screen.queryByRole('list', { name: /photo/ })).not.toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: /file/ })).getByText('VID_9.mp4')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Preview video/ })).not.toBeInTheDocument()
  })
})
