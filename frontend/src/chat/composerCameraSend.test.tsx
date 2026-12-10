import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Attachment, Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { useAttachmentDrafts } from './attachmentDrafts'
import type { MemberMap } from './names'

// 相机里点「发送」：录好的视频放进附件，传完马上发出去，框里打的字一起发；传失败、文件太大都不发

const upload = vi.hoisted(() => ({ finish: null as null | ((a: Attachment) => void), fail: null as null | ((e: unknown) => void) }))
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(() => new Promise<Attachment>((resolve, reject) => {
    upload.finish = resolve
    upload.fail = reject
  })),
}))

const sent = vi.hoisted(() => [] as { body: string; attachments: Attachment[] }[])
vi.mock('./sync', async (original) => ({
  ...(await original<typeof import('./sync')>()),
  send: vi.fn((_id: string, draft: { body: string; attachments: Attachment[] }) => sent.push(draft)),
}))

// 相机本身另有测试：这里换成一个点了就交出文件的按钮
const camera = vi.hoisted(() => ({ file: null as File | null }))
vi.mock('./CameraDialog', () => ({
  CameraDialog: ({ open, onUse, onClose }: { open: boolean; onUse: (f: File) => void; onClose: () => void }) =>
    open ? (
      <button type="button" onClick={() => {
        onUse(camera.file!)
        onClose()
      }}>
        Camera send
      </button>
    ) : null,
}))

const { Composer } = await import('./Composer')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Wang', avatarUrl: null }],
])
const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation
const video = { id: 'a1', fileName: 'video.mp4', mimeType: 'video/mp4', size: 5, image: false } as Attachment

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="Message Wang" autoFocus={false} />
    </QueryClientProvider>,
  )
}

function shootAndSend(file: File) {
  camera.file = file
  fireEvent.click(screen.getByRole('button', { name: 'Take a photo or video' }))
  fireEvent.click(screen.getByRole('button', { name: 'Camera send' }))
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(false)
  useAttachmentDrafts.setState({ byConversation: {} })
  sent.length = 0
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Send in the camera', () => {
  it('sends the video as soon as it has uploaded, with the words already typed', async () => {
    setup()
    fireEvent.change(screen.getByRole('combobox', { name: 'Message Wang' }), { target: { value: 'look' } })
    shootAndSend(new File(['v'], 'video.mp4', { type: 'video/mp4' }))
    // 还在传：先不发
    expect(sent).toHaveLength(0)
    await act(async () => upload.finish!(video))
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toBe('look')
    expect(sent[0].attachments.map((a) => a.id)).toEqual(['a1'])
  })

  it('does not send when the upload fails: the card stays for a retry', async () => {
    setup()
    shootAndSend(new File(['v'], 'video.mp4', { type: 'video/mp4' }))
    await act(async () => upload.fail!(new Error('network')))
    expect(sent).toHaveLength(0)
    expect(useAttachmentDrafts.getState().byConversation.c1?.[0].status).toBe('failed')
  })

  it('does not send the typed words alone when the video is too big to attach', async () => {
    setup()
    fireEvent.change(screen.getByRole('combobox', { name: 'Message Wang' }), { target: { value: 'look' } })
    const big = new File(['v'], 'video.mp4', { type: 'video/mp4' })
    Object.defineProperty(big, 'size', { value: 200 * 1024 * 1024 })
    shootAndSend(big)
    await act(async () => {})
    expect(sent).toHaveLength(0)
  })
})
