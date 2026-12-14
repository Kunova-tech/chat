import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Outgoing } from '../api/conversations'
import type { Attachment, Conversation, Message } from '../api/types'
import i18n from '../i18n'
import type { ChatNativeBridge } from '../native/bridge'
import type { ShellFile } from '../native/shellUpload'
import { stubViewport } from '../test/media'
import { addFiles, useAttachmentDrafts } from './attachmentDrafts'
import { dropAllPreviews } from './localPreviews'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { textDrafts } from './textDrafts'

// 安卓 App（0.7.0 起）里，相册面板选的、分享进来的大视频还在外壳那边：由外壳压（compressVideo），附件和气泡上一样先「压缩中」，
// 压好了外壳传压好的那份。压的时候移除就让外壳停下；压不了照原文件传；上传失败重试不再压；旧外壳（没有 nativeCompress）不压

type Compress = NonNullable<ChatNativeBridge['compressVideo']>
type Done = Awaited<ReturnType<Compress>>
type Job = { options: Parameters<Compress>[0]; finish: (v: Done) => void }

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('../native/bridge', async (original) => ({
  ...(await original<typeof import('../native/bridge')>()),
  get native() {
    return shell.current
  },
}))

/** 外壳的上传换成假的：按文件记着，测试里决定传完还是失败 */
type Upload = { file: ShellFile; finish: (a: Attachment) => void; fail: (e: unknown) => void }
const uploads = vi.hoisted(() => [] as Upload[])
vi.mock('../native/shellUpload', async (original) => ({
  ...(await original<typeof import('../native/shellUpload')>()),
  uploadShellFile: vi.fn((_c: string, file: ShellFile) => new Promise<Attachment>((resolve, reject) => {
    uploads.push({ file, finish: resolve, fail: reject })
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

const MB = 1024 * 1024
const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([['u1', { displayName: 'Ana', avatarUrl: null }], ['u2', { displayName: 'Wang', avatarUrl: null }]])
const chat = {
  id: 'c1', teamId: null, type: 'dm', name: null, topic: null, isPrivate: true, isDefault: false, lastSeq: 0, lastReadSeq: 0, unreadCount: 0,
  lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false, pinPosition: null, recentPosition: null,
  notifyLevel: 'all', postPolicy: 'everyone',
} as unknown as Conversation

const original: ShellFile = { shell: 'gallery', id: 'v42', name: 'VID_0001.mov', size: 80 * MB, type: 'video/quicktime' }
const compressed = { compressed: true, source: 'compressed', id: 'c-1', name: 'VID_0001.mp4', size: 15 * MB, type: 'video/mp4' } as const
const attachment = (file: ShellFile) => ({
  id: `id-${file.name}`, fileName: file.name, mimeType: file.type, size: file.size, image: false, thumbnail: false, width: null, height: null,
}) as Attachment

/** 假的外壳：compressVideo 等测试说压完；cancelCompress 让它以「没压」结束 */
let jobs: Job[] = []
let listener: ((e: { job: string; fraction: number }) => void) | undefined
function fakeShell(info: Record<string, unknown> = { nativeUpload: true, nativeCompress: true }) {
  const bridge = {
    getInfo: vi.fn(async () => ({ version: '0.7.0', ...info })),
    addListener: vi.fn((_event: string, cb: (e: { job: string; fraction: number }) => void) => {
      listener = cb
      return { remove: vi.fn() }
    }),
    compressVideo: vi.fn<Compress>((options) => new Promise<Done>((finish) => jobs.push({ options, finish }))),
    cancelCompress: vi.fn(async ({ job }: { job: string }) => jobs.find((j) => j.options.job === job)?.finish({ compressed: false })),
    discardCompressed: vi.fn(async () => {}),
  }
  shell.current = bridge as unknown as Partial<ChatNativeBridge>
  return bridge
}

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
/** 加进输入框，等外壳回答 getInfo、开始压 */
const attach = async (bridge: ReturnType<typeof fakeShell>, file: ShellFile = original) => {
  await act(() => void addFiles('c1', [file]))
  await act(async () => {
    await vi.waitFor(() => expect(bridge.getInfo).toHaveBeenCalled())
  })
}
const compressTo = (p: number) => act(() => listener?.({ job: jobs[0].options.job, fraction: p }))
const finishCompressing = (v: Done) => act(async () => jobs[0].finish(v))

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(false)
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  useMessageStore.getState().reset()
  useReplyDraft.setState({ byConversation: {} })
  dropAllPreviews()
  textDrafts.clear()
  jobs = []
  listener = undefined
  uploads.length = 0
  posts.length = 0
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(async () => {
  // 没压完的都结束掉，免得后面的测试排在它后面
  await act(async () => jobs.forEach((j) => j.finish({ compressed: false })))
  useMessageStore.getState().reset()
  await act(async () => posts.forEach((p) => p.reject(new Error('test over'))))
  shell.current = undefined
})

describe('the Android app compresses big videos it uploads itself', () => {
  it('the draft shows "Compressing" with the shell’s progress, then the shell uploads the smaller .mp4', async () => {
    const bridge = fakeShell()
    setup()
    await attach(bridge)
    await vi.waitFor(() => expect(jobs).toHaveLength(1))
    expect(jobs[0].options).toMatchObject({ source: 'gallery', id: 'v42', name: 'VID_0001.mov', type: 'video/quicktime', size: 80 * MB })
    expect(screen.getByText('Compressing 0%')).toBeInTheDocument()
    await compressTo(0.3)
    expect(screen.getByText('Compressing 30%')).toBeInTheDocument()
    expect(uploads).toHaveLength(0)

    await finishCompressing(compressed)
    expect(uploads.map((u) => u.file)).toEqual([{ shell: 'compressed', id: 'c-1', name: 'VID_0001.mp4', size: 15 * MB, type: 'video/mp4' }])
    expect(screen.getByText('Uploading 0%')).toBeInTheDocument()
    expect(drafts()[0]).toMatchObject({ name: 'VID_0001.mp4', type: 'video/mp4', size: 15 * MB })
    expect(drafts()[0].compressing).toBeUndefined()
  })

  it('sent while compressing: the bubble says "Compressing", then sends the compressed upload and lets the shell delete it', async () => {
    const bridge = fakeShell()
    setup()
    fireEvent.change(box(), { target: { value: 'from the trip' } })
    await attach(bridge)
    await vi.waitFor(() => expect(jobs).toHaveLength(1))
    fireEvent.click(sendButton())
    await compressTo(0.4)
    expect(within(bubble('from the trip')).getByText('Compressing 40%')).toBeInTheDocument()

    await finishCompressing(compressed)
    expect(within(bubble('from the trip')).getByText('Uploading 0%')).toBeInTheDocument()
    await act(async () => uploads[0].finish(attachment(uploads[0].file)))
    expect(posts.map((p) => p.message.attachmentIds)).toEqual([['id-VID_0001.mp4']])
    expect(bridge.discardCompressed).toHaveBeenCalledWith({ id: 'c-1' })
  })

  it('removing the video while it compresses stops the shell; nothing uploads', async () => {
    const bridge = fakeShell()
    setup()
    await attach(bridge)
    await vi.waitFor(() => expect(jobs).toHaveLength(1))
    await compressTo(0.2)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove VID_0001.mov' })))
    expect(bridge.cancelCompress).toHaveBeenCalledWith({ job: jobs[0].options.job })
    expect(uploads).toHaveLength(0)
    expect(drafts()).toEqual([])
  })

  it('when the shell can’t (or won’t) compress it, the original uploads as it is', async () => {
    const bridge = fakeShell()
    setup()
    await attach(bridge)
    await vi.waitFor(() => expect(jobs).toHaveLength(1))
    await finishCompressing({ compressed: false })
    expect(uploads.map((u) => u.file)).toEqual([original])
    expect(drafts()[0]).toMatchObject({ name: 'VID_0001.mov', type: 'video/quicktime' })
    expect(screen.getByText('Uploading 0%')).toBeInTheDocument()
  })

  it('retrying a failed upload uploads the compressed file again without compressing again', async () => {
    const bridge = fakeShell()
    setup()
    fireEvent.change(box(), { target: { value: 'again' } })
    await attach(bridge)
    await vi.waitFor(() => expect(jobs).toHaveLength(1))
    fireEvent.click(sendButton())
    await finishCompressing(compressed)
    await act(async () => uploads[0].fail(new Error('network')))
    fireEvent.click(within(bubble('again')).getByRole('button', { name: 'Try again' }))
    expect(bridge.compressVideo).toHaveBeenCalledTimes(1)
    expect(uploads.map((u) => u.file.id)).toEqual(['c-1', 'c-1'])
    expect(bridge.discardCompressed).not.toHaveBeenCalled()
  })

  it('an older app without nativeCompress uploads the original right away', async () => {
    const bridge = fakeShell({ nativeUpload: true })
    setup()
    await attach(bridge)
    await vi.waitFor(() => expect(uploads).toHaveLength(1))
    expect(uploads[0].file).toEqual(original)
    expect(bridge.compressVideo).not.toHaveBeenCalled()
    expect(screen.queryByText(/Compressing/)).not.toBeInTheDocument()
  })

  it('small shell files and other kinds of files are not compressed', async () => {
    const bridge = fakeShell()
    setup()
    await act(() => void addFiles('c1', [{ shell: 'share', id: 's1', name: 'plan.zip', size: 80 * MB, type: 'application/zip' }]))
    await act(() => void addFiles('c1', [{ ...original, id: 'v7', size: 8 * MB }]))
    expect(uploads.map((u) => u.file.name)).toEqual(['plan.zip', 'VID_0001.mov'])
    expect(bridge.compressVideo).not.toHaveBeenCalled()
  })
})
