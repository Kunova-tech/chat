import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Outgoing } from '../api/conversations'
import type { Attachment, Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { addFiles, useAttachmentDrafts } from './attachmentDrafts'
import { dropAllPreviews } from './localPreviews'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { textDrafts } from './textDrafts'

// 大视频上传前先在本机压缩：输入框里的附件、点了发送以后列表里的气泡先是「压缩中」，压完才「上传中」，传的是压好的 MP4。
// 压的时候移除就停下；压不了照原文件传；上传失败重试不再压一遍

/** 压缩换成假的：测试里决定压到多少、压出什么（null 是不压，照原文件传） */
type Job = { file: File; signal: AbortSignal; progress: (p: number) => void; finish: (f: File | null) => void }
const jobs = vi.hoisted(() => [] as Job[])
vi.mock('./videoCompress', async (original) => ({
  ...(await original<typeof import('./videoCompress')>()),
  worthTrying: (file: unknown) => file instanceof File && file.type.startsWith('video/'),
  compressVideo: vi.fn((file: File, { signal, onProgress }: { signal: AbortSignal; onProgress: (p: number) => void }) =>
    new Promise<File | null>((resolve) => jobs.push({ file, signal, progress: onProgress, finish: resolve }))),
}))

/** 每个文件一次上传，按文件名记着 */
type Upload = { file: File; finish: (a: Attachment) => void; fail: (e: unknown) => void; progress: (p: number) => void }
const uploads = vi.hoisted(() => [] as Upload[])
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn((_c: string, file: File, onProgress: (p: number) => void) => new Promise<Attachment>((resolve, reject) => {
    uploads.push({ file, finish: resolve, fail: reject, progress: onProgress })
  })),
}))

type Post = { clientMsgId: string; message: Outgoing; resolve: (m: Message) => void; reject: (e: unknown) => void }
const posts = vi.hoisted(() => [] as Post[])
vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  fetchMessages: vi.fn(async () => ({ messages: [], hasMore: false, syncSeq: 0, clearedSeq: 0 })),
  markRead: vi.fn(async () => {}),
  useReads: () => ({ data: [] }),
  sendMessage: vi.fn((_c: string, clientMsgId: string, message: Outgoing) => new Promise<Message>((resolve, reject) => {
    posts.push({ clientMsgId, message, resolve, reject })
  })),
}))

const { Composer } = await import('./Composer')
const { MessageList } = await import('./MessageList')
const { compressVideo } = await import('./videoCompress')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([['u1', { displayName: 'Ana', avatarUrl: null }], ['u2', { displayName: 'Wang', avatarUrl: null }]])
const chat = {
  id: 'c1', teamId: null, type: 'dm', name: null, topic: null, isPrivate: true, isDefault: false, lastSeq: 0, lastReadSeq: 0, unreadCount: 0,
  lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false, pinPosition: null, recentPosition: null,
  notifyLevel: 'all', postPolicy: 'everyone',
} as unknown as Conversation

const original = () => new File(['original video bytes'], 'IMG_0001.MOV', { type: 'video/quicktime' })
const compressed = () => new File(['small'], 'IMG_0001.mp4', { type: 'video/mp4' })
const attachment = (file: File) => ({
  id: `id-${file.name}`, fileName: file.name, mimeType: file.type, size: file.size, image: false, thumbnail: false, width: null, height: null,
}) as Attachment

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={chat} title="c1" members={members} />
        <Composer conversation={chat} members={members} placeholder="Message c1" autoFocus={false} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const box = () => screen.getByRole('combobox', { name: 'Message c1' })
const sendButton = () => screen.getByRole('button', { name: 'Send' })
const drafts = () => useAttachmentDrafts.getState().byConversation.c1 ?? []
const log = () => screen.getByRole('log')
const bubble = (text: string) => within(log()).getByText(text).closest('.msg') as HTMLElement
const attach = () => act(() => void addFiles('c1', [original()]))
const compressTo = (p: number) => act(() => jobs[0].progress(p))
const finishCompressing = (file: File | null) => act(async () => jobs[0].finish(file))

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(false)
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  useMessageStore.getState().reset()
  useReplyDraft.setState({ byConversation: {} })
  dropAllPreviews()
  textDrafts.clear()
  jobs.length = 0
  uploads.length = 0
  posts.length = 0
  vi.mocked(compressVideo).mockClear()
  URL.createObjectURL = vi.fn((f: Blob) => `blob:${(f as File).name}`)
  URL.revokeObjectURL = vi.fn()
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(async () => {
  useMessageStore.getState().reset()
  await act(async () => posts.forEach((p) => p.reject(new Error('test over'))))
})

describe('compressing a big video before it uploads', () => {
  it('the draft shows "Compressing" first, then uploads the smaller .mp4 and shows "Uploading"', async () => {
    setup()
    await attach()
    expect(jobs.map((j) => j.file.name)).toEqual(['IMG_0001.MOV'])
    expect(uploads).toHaveLength(0)
    expect(screen.getByText('Compressing 0%')).toBeInTheDocument()
    await compressTo(0.3)
    expect(screen.getByText('Compressing 30%')).toBeInTheDocument()
    // 压缩中也能点发送（和上传中一样）
    expect(sendButton()).toBeEnabled()

    await finishCompressing(compressed())
    expect(uploads.map((u) => [u.file.name, u.file.type])).toEqual([['IMG_0001.mp4', 'video/mp4']])
    expect(screen.getByText('Uploading 0%')).toBeInTheDocument()
    expect(screen.queryByText(/Compressing/)).not.toBeInTheDocument()
    // 草稿的名字、大小换成压好的；预览还是原文件
    expect(drafts()[0]).toMatchObject({ name: 'IMG_0001.mp4', type: 'video/mp4', size: 5, previewUrl: 'blob:IMG_0001.MOV' })
    expect(drafts()[0].compressing).toBeUndefined()
  })

  it('sent while compressing: the bubble shows "Compressing n%", then "Uploading", then sends the .mp4', async () => {
    setup()
    fireEvent.change(box(), { target: { value: 'from the trip' } })
    await attach()
    fireEvent.click(sendButton())
    const mine = bubble('from the trip')
    await compressTo(0.4)
    expect(within(mine).getByText('Compressing 40%')).toBeInTheDocument()
    const ring = within(mine).getByRole('progressbar', { name: 'IMG_0001.MOV' })
    expect(ring).toHaveAttribute('aria-valuenow', '40')
    expect(ring).toHaveAttribute('aria-valuetext', 'Compressing 40%')
    expect(ring).toHaveClass('is-compressing')

    await finishCompressing(compressed())
    expect(within(mine).getByText('Uploading 0%')).toBeInTheDocument()
    const uploading = within(mine).getByRole('progressbar', { name: 'IMG_0001.mp4' })
    expect(uploading).toHaveAttribute('aria-valuetext', 'Uploading 0%')
    expect(uploading).not.toHaveClass('is-compressing')
    await act(async () => uploads[0].finish(attachment(uploads[0].file)))
    expect(posts.map((p) => p.message.attachmentIds)).toEqual([['id-IMG_0001.mp4']])
  })

  it('removing the video while it compresses stops the compression; nothing uploads', async () => {
    setup()
    await attach()
    await compressTo(0.2)
    fireEvent.click(screen.getByRole('button', { name: 'Remove IMG_0001.MOV' }))
    expect(jobs[0].signal.aborted).toBe(true)
    await finishCompressing(null)
    expect(uploads).toHaveLength(0)
    expect(drafts()).toEqual([])
  })

  it('cancelling the message while it compresses puts the video back, still compressing', async () => {
    setup()
    fireEvent.change(box(), { target: { value: 'not yet' } })
    await attach()
    fireEvent.click(sendButton())
    fireEvent.click(within(bubble('not yet')).getByRole('button', { name: 'Cancel' }))
    expect(jobs[0].signal.aborted).toBe(false)
    await compressTo(0.5)
    expect(screen.getByText('Compressing 50%')).toBeInTheDocument()
    await finishCompressing(compressed())
    expect(uploads.map((u) => u.file.name)).toEqual(['IMG_0001.mp4'])
    expect(posts).toHaveLength(0)
  })

  it('when it can’t be compressed, the original uploads as it is', async () => {
    setup()
    await attach()
    await finishCompressing(null)
    expect(uploads.map((u) => [u.file.name, u.file.type])).toEqual([['IMG_0001.MOV', 'video/quicktime']])
    expect(drafts()[0]).toMatchObject({ name: 'IMG_0001.MOV', type: 'video/quicktime' })
    expect(screen.getByText('Uploading 0%')).toBeInTheDocument()
  })

  it('retrying a failed upload uploads the compressed file again without compressing again', async () => {
    setup()
    fireEvent.change(box(), { target: { value: 'again' } })
    await attach()
    fireEvent.click(sendButton())
    await finishCompressing(compressed())
    await act(async () => uploads[0].fail(new Error('network')))
    fireEvent.click(within(bubble('again')).getByRole('button', { name: 'Try again' }))
    expect(compressVideo).toHaveBeenCalledTimes(1)
    expect(uploads.map((u) => u.file.name)).toEqual(['IMG_0001.mp4', 'IMG_0001.mp4'])
    expect(uploads[1].file).toBe(uploads[0].file)
    expect(within(bubble('again')).getByText('Uploading 0%')).toBeInTheDocument()
  })

  it('photos and other files upload right away', async () => {
    setup()
    await act(() => void addFiles('c1', [new File(['p'], 'photo.png', { type: 'image/png' }), new File(['d'], 'plan.pdf', { type: 'application/pdf' })]))
    expect(jobs).toHaveLength(0)
    expect(uploads.map((u) => u.file.name)).toEqual(['photo.png', 'plan.pdf'])
  })

  it('on a phone the tile says "Compressing" over the video', async () => {
    stubViewport(true)
    setup()
    await attach()
    await compressTo(0.6)
    expect(screen.getByRole('progressbar', { name: 'Compressing 60%' })).toHaveClass('is-compressing')
    expect(document.querySelector('.composer-photo-phase')).toHaveTextContent('Compressing')
    await finishCompressing(compressed())
    expect(screen.getByRole('progressbar', { name: 'Uploading 0%' })).not.toHaveClass('is-compressing')
    expect(document.querySelector('.composer-photo-phase')).toBeNull()
  })
})
