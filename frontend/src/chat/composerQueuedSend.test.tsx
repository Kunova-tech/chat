import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Outgoing } from '../api/conversations'
import type { Attachment, Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { addFiles, sendDrafts, useAttachmentDrafts, forgetAttachmentDrafts } from './attachmentDrafts'
import { IMAGE_MARK } from './inlineImages'
import { dropAllPreviews } from './localPreviews'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { textDrafts } from './textDrafts'

// 文件还在传时也能点发送：输入框马上清空，这条马上出现在消息列表最下面（本机预览加上传进度），
// 传完自动发出去（换了会话也照发），同一个气泡变成「发送中」，服务器收到后换成正式的消息，不重复、不闪。
// 点「取消」字和文件放回输入框；传失败气泡变成「没发出去」，能重试、放回输入框、删除

/** 每个文件一次上传，按文件名记着，测试里决定什么时候传完、传到多少、传失败 */
type Upload = { finish: (a: Attachment) => void; fail: (e: unknown) => void; progress: (p: number) => void }
const uploads = vi.hoisted(() => new Map<string, Upload>())
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn((_c: string, file: File, onProgress: (p: number) => void) => new Promise<Attachment>((resolve, reject) => {
    uploads.set(file.name, { finish: resolve, fail: reject, progress: onProgress })
  })),
}))

/** 发给服务器的消息（sync 的 send 真的在跑，只换掉 HTTP），测试里决定服务器什么时候收到 */
type Post = { conversationId: string; clientMsgId: string; message: Outgoing; resolve: (m: Message) => void; reject: (e: unknown) => void }
const posts = vi.hoisted(() => [] as Post[])
vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  fetchMessages: vi.fn(async () => ({ messages: [], hasMore: false, syncSeq: 0, clearedSeq: 0 })),
  markRead: vi.fn(async () => {}),
  useReads: () => ({ data: [] }),
  sendMessage: vi.fn((conversationId: string, clientMsgId: string, message: Outgoing) => new Promise<Message>((resolve, reject) => {
    posts.push({ conversationId, clientMsgId, message, resolve, reject })
  })),
}))

const { Composer } = await import('./Composer')
const { MessageList } = await import('./MessageList')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Wang', avatarUrl: null }],
  ['u3', { displayName: 'Li', avatarUrl: null }],
])
const chat = (id: string, other: string) => ({
  id, teamId: null, type: 'dm', name: null, topic: null, isPrivate: true, isDefault: false, lastSeq: 0, lastReadSeq: 0, unreadCount: 0,
  lastMessageAt: null, memberIds: ['u1', other], mentionCount: 0, pinned: false, pinPosition: null, recentPosition: null,
  notifyLevel: 'all', postPolicy: 'everyone',
}) as unknown as Conversation
const withWang = chat('c1', 'u2')
const withLi = chat('c2', 'u3')

const kinds: Record<string, string> = { mp4: 'video/mp4', png: 'image/png', pdf: 'application/pdf' }
const kind = (name: string) => kinds[name.split('.').pop()!]
const attachment = (name: string) => ({
  id: `id-${name}`, fileName: name, mimeType: kind(name), size: 5, image: kind(name) === 'image/png', thumbnail: kind(name) === 'image/png',
  width: kind(name) === 'image/png' ? 800 : null, height: kind(name) === 'image/png' ? 600 : null,
}) as Attachment
const file = (name: string) => new File(['v'], name, { type: kind(name) })
const finish = (name: string) => act(async () => uploads.get(name)!.finish(attachment(name)))
const fail = (name: string) => act(async () => uploads.get(name)!.fail(new Error('network')))
const progress = (name: string, p: number) => act(() => uploads.get(name)!.progress(p))

let seq = 0
/** 服务器收到了第 i 条：返回正式的消息（和推送、补拉来的是同一条） */
const echo = (i: number) => act(async () => {
  const p = posts[i]
  seq++
  p.resolve({
    id: `m-${seq}`, conversationId: p.conversationId, seq, updatedSeq: seq, senderId: 'u1', clientMsgId: p.clientMsgId, body: p.message.body,
    replyToId: p.message.replyToId ?? null, replyTo: null, mentionIds: p.message.mentionIds ?? [], mentionsAll: false, reactions: [],
    attachments: (p.message.attachmentIds ?? []).map((id) => attachment(id.slice(3))), editedAt: null, deletedAt: null,
    createdAt: new Date().toISOString(), systemEvent: null,
  })
})

function setup(conversation = withWang) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  const view = (c: Conversation) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={c} title={c.id} members={members} />
        <Composer conversation={c} members={members} placeholder={`Message ${c.id}`} autoFocus={false} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const result = render(view(conversation))
  return { ...result, switchTo: (c: Conversation) => result.rerender(view(c)) }
}

const box = (id = 'c1') => screen.getByRole('combobox', { name: `Message ${id}` })
const type = (value: string, id = 'c1') => fireEvent.change(box(id), { target: { value } })
const attach = (...names: string[]) => act(() => void addFiles('c1', names.map(file)))
const sendButton = () => screen.getByRole('button', { name: 'Send' })
const composerFiles = () => (useAttachmentDrafts.getState().byConversation.c1 ?? []).map((d) => [d.name, d.status])
const log = () => screen.getByRole('log')
/** 消息列表里写着这句话的气泡 */
const bubble = (text: string) => within(log()).getByText(text).closest('.msg') as HTMLElement
/** 列表里自己这几条从上到下的顺序（按每条里写的字认） */
const bubbleOrder = (...texts: string[]) =>
  [...log().querySelectorAll('.msg')].map((m) => texts.find((text) => m.textContent?.includes(text)))

const quoted = {
  id: 'm1', conversationId: 'c1', seq: 1, updatedSeq: 1, senderId: 'u2', clientMsgId: 'x1', body: 'Meeting tomorrow?', replyToId: null,
  replyTo: null, mentionIds: [], mentionsAll: false, reactions: [], attachments: [], editedAt: null, deletedAt: null,
  createdAt: '2026-12-08T12:22:00Z', systemEvent: null,
} as unknown as Message

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(false)
  // 上一个测试没传完的也停掉，不然一直占着排队的位置
  await forgetAttachmentDrafts()
  useMessageStore.getState().reset()
  useReplyDraft.setState({ byConversation: {} })
  dropAllPreviews()
  textDrafts.clear()
  uploads.clear()
  posts.length = 0
  URL.createObjectURL = vi.fn((f: Blob) => `blob:${(f as File).name}`)
  URL.revokeObjectURL = vi.fn()
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(async () => {
  // 没让服务器收下的都算没发出去：sync 每个会话一条发送队列（一条有了结果才发下一条），留着没结果的会卡住下一个测试。
  // 先清掉「发送中」，排在后面的轮到时就不发了
  useMessageStore.getState().reset()
  await act(async () => posts.forEach((p) => p.reject(new Error('test over'))))
  vi.unstubAllGlobals()
})

describe.each([
  ['on a computer', false],
  ['on a phone', true],
])('sending while a photo is still uploading (%s)', (_where, phone) => {
  beforeEach(() => stubViewport(phone))

  it('shows the message at the bottom right away with the photo and its progress, then sends it in place', async () => {
    setup()
    type('look at this')
    await attach('photo.png')
    expect(sendButton()).toBeEnabled()
    fireEvent.click(sendButton())

    // 输入框空了，文件也拿走了；列表最下面是这条，图片用本机预览，上面画着进度
    expect(box()).toHaveValue('')
    expect(composerFiles()).toEqual([])
    const mine = bubble('look at this')
    expect(mine).toHaveClass('is-pending')
    expect(within(mine).getByRole('progressbar', { name: 'photo.png' })).toHaveAttribute('aria-valuenow', '0')
    expect(within(mine).getByText('Uploading 0%')).toBeInTheDocument()
    const img = mine.querySelector('img')!
    expect(img).toHaveAttribute('src', 'blob:photo.png')
    const id = useAttachmentDrafts.getState().queued.c1[0].id

    await progress('photo.png', 0.4)
    expect(within(mine).getByRole('progressbar', { name: 'photo.png' })).toHaveAttribute('aria-valuenow', '40')
    expect(within(mine).getByText('Uploading 40%')).toBeInTheDocument()
    expect(posts).toHaveLength(0)

    // 传完：同一个气泡、同一张图变成「发送中」，用的是点发送时定好的 clientMsgId
    await finish('photo.png')
    expect(posts.map((p) => [p.clientMsgId, p.message.body, p.message.attachmentIds])).toEqual([[id, 'look at this', ['id-photo.png']]])
    expect(bubble('look at this')).toBe(mine)
    expect(within(mine).getByText('Sending…')).toBeInTheDocument()
    expect(within(mine).queryByRole('progressbar')).not.toBeInTheDocument()
    expect(mine.querySelector('img')).toBe(img)
    expect(img).toHaveAttribute('src', '/api/files/id-photo.png/thumbnail')
    expect(img.style.backgroundImage).toBe('url("blob:photo.png")')

    // 服务器收到：换成正式的消息，只有一条；服务器的缩略图下载完以前底下还垫着本机预览，不闪
    await echo(0)
    expect(within(log()).getAllByText('look at this')).toHaveLength(1)
    const sent = bubble('look at this')
    expect(sent).not.toHaveClass('is-pending')
    const shown = sent.querySelector('img')!
    expect(shown).toHaveAttribute('src', '/api/files/id-photo.png/thumbnail')
    expect(shown.style.backgroundImage).toBe('url("blob:photo.png")')
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:photo.png')
  })
})

describe('sending while uploading', () => {
  it('a video shows its first frame with the progress instead of the play button; a file card shows the percentage', async () => {
    setup()
    await attach('clip.mp4', 'plan.pdf')
    fireEvent.click(sendButton())
    expect(log().querySelector('video')).toHaveAttribute('src', 'blob:clip.mp4#t=0.1')
    expect(log().querySelector('.attachment-video-play')).toBeNull()
    expect(within(log()).getByRole('progressbar', { name: 'clip.mp4' })).toBeInTheDocument()
    const card = within(log()).getByRole('progressbar', { name: 'plan.pdf' })
    expect(card).toHaveTextContent('0%')
    await progress('plan.pdf', 0.5)
    expect(card).toHaveTextContent('50%')
    expect(card.closest('a')).not.toHaveAttribute('href')

    // 传完、服务器收到：视频还是用本机的文件画第一帧（不用再从服务器拿）
    await finish('clip.mp4')
    await finish('plan.pdf')
    await echo(0)
    expect(log().querySelector('.msg:not(.is-pending) video')).toHaveAttribute('src', 'blob:clip.mp4#t=0.1')
    expect(log().querySelector('.attachment-video-play')).not.toBeNull()
  })

  it('files whose turn has not come say they are waiting, not 0%', async () => {
    setup()
    type('raw files')
    for (const name of ['1.zip', '2.zip', '3.zip', '4.zip']) await attach(name)
    fireEvent.click(sendButton())
    const first = bubble('raw files')
    expect(within(first).getByRole('progressbar', { name: '3.zip' })).toHaveTextContent('0%')
    expect(within(first).getByRole('progressbar', { name: '4.zip' })).toHaveTextContent('Waiting')
    expect(within(first).getByText('Uploading 0%')).toBeInTheDocument()

    type('one more')
    await attach('5.zip')
    fireEvent.click(sendButton())
    expect(within(bubble('one more')).getByText('Waiting to upload')).toBeInTheDocument()
  })

  it('still sends after switching to another conversation', async () => {
    const { switchTo } = setup()
    type('for Wang')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    switchTo(withLi)
    expect(box('c2')).toHaveValue('')
    expect(screen.queryByText('for Wang')).not.toBeInTheDocument()
    await finish('clip.mp4')
    expect(posts.map((p) => [p.conversationId, p.message.body])).toEqual([['c1', 'for Wang']])
  })

  it('still sends when the conversation is closed (another page)', async () => {
    const { unmount } = setup()
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    unmount()
    await finish('clip.mp4')
    expect(posts.map((p) => p.message.attachmentIds)).toEqual([['id-clip.mp4']])
  })

  it('a failed upload turns the message into "not sent": nothing goes out, the words typed meanwhile stay', async () => {
    setup()
    type('see the clip')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    type('typed meanwhile')

    await fail('clip.mp4')
    expect(posts).toHaveLength(0)
    const mine = bubble('see the clip')
    expect(within(mine).getByRole('alert')).toHaveTextContent('Not sent: a file didn’t upload.')
    expect(within(mine).getByRole('progressbar', { name: 'clip.mp4' })).toHaveTextContent('!')
    expect(box()).toHaveValue('typed meanwhile')
    expect(composerFiles()).toEqual([])
  })

  it('retry uploads the file again and then sends, with the reply and @', async () => {
    setup()
    useReplyDraft.getState().set('c1', quoted)
    type('@Wa')
    fireEvent.mouseDown(screen.getByRole('option', { name: /Wang/ }))
    type('@Wang see the clip')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    await fail('clip.mp4')

    const mine = bubble('@Wang see the clip')
    // 回复的那条列表里没加载到，也照样显示引用（点发送时记下的）
    expect(within(mine).getByText('Meeting tomorrow?')).toBeInTheDocument()
    fireEvent.click(within(mine).getByRole('button', { name: 'Try again' }))
    expect(within(mine).getByText('Uploading 0%')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await finish('clip.mp4')
    expect(posts).toHaveLength(1)
    expect(posts[0].message).toMatchObject({ body: '@Wang see the clip', replyToId: 'm1', mentionIds: ['u2'], attachmentIds: ['id-clip.mp4'] })
    expect(bubble('@Wang see the clip')).toBe(mine)
  })

  it('"put back" after a failed upload returns the words, reply and file (to retry there) into the composer', async () => {
    setup()
    useReplyDraft.getState().set('c1', quoted)
    type('later')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    await fail('clip.mp4')
    type('typed meanwhile')
    fireEvent.click(within(bubble('later')).getByRole('button', { name: 'Put back in message box' }))

    expect(within(log()).queryByText('later')).not.toBeInTheDocument()
    expect(box()).toHaveValue('later\ntyped meanwhile')
    expect(composerFiles()).toEqual([['clip.mp4', 'failed']])
    expect(screen.getByText('Meeting tomorrow?')).toBeInTheDocument()
    expect(sendButton()).toBeDisabled()
    expect(posts).toHaveLength(0)
  })

  it('delete after a failed upload drops the message and its file', async () => {
    setup()
    type('never mind')
    await attach('photo.png')
    fireEvent.click(sendButton())
    await fail('photo.png')
    fireEvent.click(within(bubble('never mind')).getByRole('button', { name: 'Delete' }))
    expect(within(log()).queryByText('never mind')).not.toBeInTheDocument()
    expect(box()).toHaveValue('')
    expect(composerFiles()).toEqual([])
    expect(useAttachmentDrafts.getState().queued.c1).toEqual([])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo.png')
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
    expect(box()).toHaveValue('')
    expect(within(bubble('later')).getByRole('alert')).toHaveTextContent('Not sent')
  })

  it('cancel removes the message and puts the words and the file back (still uploading); nothing goes out', async () => {
    setup()
    type('maybe not')
    await attach('clip.mp4')
    fireEvent.click(sendButton())
    fireEvent.click(within(bubble('maybe not')).getByRole('button', { name: 'Cancel' }))
    expect(within(log()).queryByText('maybe not')).not.toBeInTheDocument()
    expect(box()).toHaveValue('maybe not')
    expect(composerFiles()).toEqual([['clip.mp4', 'uploading']])
    await finish('clip.mp4')
    expect(posts).toHaveLength(0)
    expect(composerFiles()).toEqual([['clip.mp4', 'done']])
  })

  it('sends in the order Send was pressed: later messages show below and wait for the one still uploading', async () => {
    setup()
    type('first')
    await attach('big.mp4')
    fireEvent.click(sendButton())
    type('second')
    await attach('small.mp4')
    fireEvent.click(sendButton())
    type('third, words only')
    fireEvent.click(sendButton())
    expect(bubbleOrder('first', 'second', 'third')).toEqual(['first', 'second', 'third'])
    expect(within(bubble('third, words only')).getByText('Sending…')).toBeInTheDocument()

    await finish('small.mp4')
    expect(posts).toHaveLength(0)
    await finish('big.mp4')
    // sync 一条一条发：服务器收下前一条才发下一条
    expect(posts.map((p) => p.message.body)).toEqual(['first'])
    await echo(0)
    await echo(1)
    expect(posts.map((p) => p.message.body)).toEqual(['first', 'second', 'third, words only'])
    expect(bubbleOrder('first', 'second', 'third')).toEqual(['first', 'second', 'third'])
  })

  it('cancelling the first lets the ones behind it go', async () => {
    setup()
    type('first')
    await attach('big.mp4')
    fireEvent.click(sendButton())
    type('second')
    fireEvent.click(sendButton())
    fireEvent.click(within(bubble('first')).getByRole('button', { name: 'Cancel' }))
    await act(async () => {})
    expect(posts.map((p) => p.message.body)).toEqual(['second'])
    expect(box()).toHaveValue('first')
  })

  it('images inside the words keep their place in the message while uploading', async () => {
    setup()
    await attach('photo.png')
    act(() => sendDrafts('c1', { text: `top${IMAGE_MARK}bottom`, replyTo: null, picked: [], pickedAll: null }))
    const inline = log().querySelector('.msg-inline')!
    expect([...inline.children].map((el) => el.querySelector('img')?.getAttribute('src') ?? el.textContent)).toEqual([
      'top', 'blob:photo.png', 'bottom',
    ])
    await finish('photo.png')
    expect(posts[0].message).toMatchObject({ body: `top${IMAGE_MARK}bottom`, attachmentIds: ['id-photo.png'] })
  })

  it('a message with nothing uploading goes out right away', async () => {
    setup()
    type('hello')
    fireEvent.click(sendButton())
    expect(within(bubble('hello')).getByText('Sending…')).toBeInTheDocument()
    await act(async () => {})
    expect(posts.map((p) => p.message.body)).toEqual(['hello'])
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    await echo(0)
    expect(within(log()).getAllByText('hello')).toHaveLength(1)
  })

  it('after a reload, a message that was still waiting comes back into the composer and is not sent', async () => {
    useAttachmentDrafts.setState({ queued: { c1: [{
      id: 'q1', conversationId: 'c1', text: 'from before', replyTo: quoted, picked: [], pickedAll: null, state: 'restored', drafts: [],
      createdAt: '2026-12-13T08:00:00Z',
    }] } })
    setup()
    expect(box()).toHaveValue('from before')
    expect(screen.getByText('Meeting tomorrow?')).toBeInTheDocument()
    expect(screen.getByText(/weren’t sent/)).toBeInTheDocument()
    expect(useAttachmentDrafts.getState().queued.c1).toEqual([])
    expect(within(log()).queryByText('from before')).not.toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })
})
