import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Attachment, Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { addFiles, useAttachmentDrafts } from './attachmentDrafts'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { textDrafts } from './textDrafts'

// 文件还在传时也能点发送：输入框马上清空，传完自动发出去（换了会话也照发）；传失败、点了取消，字和文件放回输入框

/** 每个文件一次上传，按文件名记着，测试里决定什么时候传完、传失败 */
const uploads = vi.hoisted(() => new Map<string, { finish: (a: Attachment) => void; fail: (e: unknown) => void }>())
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn((_c: string, file: File) => new Promise<Attachment>((resolve, reject) => {
    uploads.set(file.name, { finish: resolve, fail: reject })
  })),
}))

type Sent = { conversationId: string; body: string; replyToId: string | null; mentionIds: string[]; attachments: Attachment[] }
const sent = vi.hoisted(() => [] as Sent[])
vi.mock('./sync', async (original) => ({
  ...(await original<typeof import('./sync')>()),
  send: vi.fn((conversationId: string, draft: Omit<Sent, 'conversationId'>) => sent.push({ conversationId, ...draft })),
}))

const { Composer } = await import('./Composer')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Wang', avatarUrl: null }],
  ['u3', { displayName: 'Li', avatarUrl: null }],
])
const chat = (id: string, other: string) =>
  ({ id, teamId: null, type: 'dm', memberIds: ['u1', other], postPolicy: 'everyone' }) as unknown as Conversation
const withWang = chat('c1', 'u2')
const withLi = chat('c2', 'u3')

const attachment = (name: string) => ({ id: `id-${name}`, fileName: name, mimeType: 'video/mp4', size: 5, image: false }) as Attachment
const clip = (name: string) => new File(['v'], name, { type: 'video/mp4' })
const finish = (name: string) => act(async () => uploads.get(name)!.finish(attachment(name)))
const fail = (name: string) => act(async () => uploads.get(name)!.fail(new Error('network')))

function setup(conversation = withWang) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  const view = (c: Conversation) => (
    <QueryClientProvider client={client}>
      <Composer conversation={c} members={members} placeholder={`Message ${c.id}`} autoFocus={false} />
    </QueryClientProvider>
  )
  const result = render(view(conversation))
  return { ...result, switchTo: (c: Conversation) => result.rerender(view(c)) }
}

const box = (id = 'c1') => screen.getByRole('combobox', { name: `Message ${id}` })
const type = (value: string, id = 'c1') => fireEvent.change(box(id), { target: { value } })
const attach = (...names: string[]) => act(() => void addFiles('c1', names.map(clip)))
const sendButton = () => screen.getByRole('button', { name: 'Send' })
const composerFiles = () => (useAttachmentDrafts.getState().byConversation.c1 ?? []).map((d) => [d.name, d.status])

const quoted = {
  id: 'm1', conversationId: 'c1', seq: 1, updatedSeq: 1, senderId: 'u2', clientMsgId: 'x1', body: 'Meeting tomorrow?', replyToId: null,
  replyTo: null, mentionIds: [], mentionsAll: false, reactions: [], attachments: [], editedAt: null, deletedAt: null,
  createdAt: '2026-12-08T12:22:00Z', systemEvent: null,
} as unknown as Message

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(false)
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  useReplyDraft.setState({ byConversation: {} })
  textDrafts.clear()
  uploads.clear()
  sent.length = 0
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe.each([
  ['on a computer', false],
  ['on a phone', true],
])('sending while a file is still uploading (%s)', (_where, phone) => {
  beforeEach(() => stubViewport(phone))

  it('clears the composer right away and sends once the upload is done', async () => {
    setup()
    useReplyDraft.getState().set('c1', quoted)
    type('look at this')
    await attach('clip.mp4')
    expect(sendButton()).toBeEnabled()
    fireEvent.click(sendButton())

    // 输入框空了，文件也拿走了；上面一条「正在上传，传完自动发送」
    expect(box()).toHaveValue('')
    expect(composerFiles()).toEqual([])
    expect(screen.queryByText('Meeting tomorrow?')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Uploading, sends automatically when done · 0%')
    expect(sent).toHaveLength(0)

    await finish('clip.mp4')
    expect(sent).toEqual([{
      conversationId: 'c1', body: 'look at this', replyToId: 'm1', mentionIds: [], mentionsAll: false,
      attachments: [attachment('clip.mp4')],
    }])
    expect(screen.queryByText(/sends automatically/)).not.toBeInTheDocument()
  })
})

describe('sending while uploading', () => {
  it('still sends after switching to another conversation', async () => {
    const { switchTo } = setup()
    type('for Wang')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    switchTo(withLi)
    expect(box('c2')).toHaveValue('')
    await finish('clip.mp4')
    expect(sent.map((s) => [s.conversationId, s.body])).toEqual([['c1', 'for Wang']])
  })

  it('still sends when the composer is gone (another page)', async () => {
    const { unmount } = setup()
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    unmount()
    await finish('clip.mp4')
    expect(sent.map((s) => s.attachments.map((a) => a.id))).toEqual([['id-clip.mp4']])
  })

  it('keeps the words, @ and the file when the upload fails: nothing is sent and the composer says so', async () => {
    setup()
    useReplyDraft.getState().set('c1', quoted)
    type('@Wa')
    fireEvent.mouseDown(screen.getByRole('option', { name: /Wang/ }))
    type('@Wang see the clip')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    type('typed meanwhile')

    await fail('clip.mp4')
    expect(sent).toHaveLength(0)
    // 放回输入框：先前那条的字在前面，后来打的接在后面；文件是传失败的样子，能重试；回复也回来了
    expect(box()).toHaveValue('@Wang see the clip\ntyped meanwhile')
    expect(composerFiles()).toEqual([['clip.mp4', 'failed']])
    expect(screen.getByText('Meeting tomorrow?')).toBeInTheDocument()
    expect(screen.getByText(/Not sent: a file didn’t upload/)).toBeInTheDocument()
    expect(sendButton()).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Upload again' }))
    await finish('clip.mp4')
    expect(sent).toHaveLength(0)
    fireEvent.click(sendButton())
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ body: '@Wang see the clip\ntyped meanwhile', replyToId: 'm1', mentionIds: ['u2'] })
    expect(sent[0].attachments.map((a) => a.id)).toEqual(['id-clip.mp4'])
  })

  it('a failed upload shows up when coming back to that conversation', async () => {
    const { switchTo } = setup()
    type('later')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    switchTo(withLi)
    await fail('clip.mp4')
    expect(box('c2')).toHaveValue('')
    switchTo(withWang)
    expect(box()).toHaveValue('later')
    expect(screen.getByText(/Not sent: a file didn’t upload/)).toBeInTheDocument()
  })

  it('cancel puts the words and the file back (still uploading) and nothing goes out', async () => {
    setup()
    type('maybe not')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    fireEvent.click(screen.getByRole('button', { name: /put it back in the message box/ }))
    expect(box()).toHaveValue('maybe not')
    expect(composerFiles()).toEqual([['clip.mp4', 'uploading']])
    expect(screen.queryByText(/sends automatically/)).not.toBeInTheDocument()
    await finish('clip.mp4')
    expect(sent).toHaveLength(0)
    expect(composerFiles()).toEqual([['clip.mp4', 'done']])
  })

  it('sends in the order Send was pressed: a later message waits for the one still uploading', async () => {
    setup()
    type('first')
    await attach('big.mp4')
    fireEvent.click(sendButton())
    type('second')
    await attach('small.mp4')
    fireEvent.click(sendButton())
    type('third, words only')
    fireEvent.click(sendButton())
    expect(screen.getByRole('status')).toHaveTextContent('3 messages uploading')

    await finish('small.mp4')
    expect(sent).toHaveLength(0)
    await finish('big.mp4')
    expect(sent.map((s) => s.body)).toEqual(['first', 'second', 'third, words only'])
  })

  it('a message with nothing uploading goes out right away', async () => {
    setup()
    type('hello')
    fireEvent.click(sendButton())
    expect(sent.map((s) => s.body)).toEqual(['hello'])
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
  it('after a reload, a message that was still waiting comes back into the composer and is not sent', async () => {
    useAttachmentDrafts.setState({ queued: { c1: [{
      id: 'q1', conversationId: 'c1', text: 'from before', replyTo: quoted, picked: [], pickedAll: null, state: 'restored', drafts: [],
    }] } })
    setup()
    expect(box()).toHaveValue('from before')
    expect(screen.getByText('Meeting tomorrow?')).toBeInTheDocument()
    expect(screen.getByText(/weren’t sent/)).toBeInTheDocument()
    expect(useAttachmentDrafts.getState().queued.c1).toEqual([])
    expect(sent).toHaveLength(0)
  })
})
