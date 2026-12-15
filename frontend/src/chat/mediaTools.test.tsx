import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, Message } from '../api/types'
import i18n from '../i18n'
import { useAttachmentDrafts } from './attachmentDrafts'
import { ImageViewer } from './ImageViewer'
import { sendEditedImage, useSendPreviewRequest, type MediaSource } from './mediaSource'
import { useReplyDraft } from './replyDraft'

// 看大图里的「编辑」「转发」：编辑好的图放进输入框、引用原消息、请输入框打开发图预览；转发只转这一张

vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(() => new Promise(() => {})),
}))

// 转发弹窗要拉会话列表：这里只看它收到了什么
const forwardProps = vi.hoisted(() => ({ current: null as null | { messages: { id: string }[]; attachmentId?: string } }))
vi.mock('./ForwardDialog', () => ({
  ForwardDialog: (props: { messages: { id: string }[]; attachmentId?: string }) => {
    forwardProps.current = props
    return <div role="dialog" aria-label="Forward" />
  },
}))

const photo: Attachment = {
  id: 'a1', fileName: 'shot.png', mimeType: 'image/png', size: 10, width: 10, height: 10, image: true, thumbnail: false,
}
const clip: Attachment = { id: 'v1', fileName: 'v.mp4', mimeType: 'video/mp4', size: 10, width: null, height: null, image: false, thumbnail: false }
const message = { id: 'm1', conversationId: 'c1', seq: 7, senderId: 'u2', body: 'look', attachments: [photo] } as unknown as Message
const source: MediaSource = { conversationId: 'c1', messageId: 'm1', seq: 7, message }

function wrap(node: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>)
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  useSendPreviewRequest.setState({ byConversation: {} })
  useReplyDraft.getState().set('c1', undefined)
  forwardProps.current = null
})

afterEach(() => vi.unstubAllGlobals())

describe('sendEditedImage', () => {
  it('puts the picture in that composer, replies to the message and asks for the send preview', () => {
    const file = new File(['x'], 'shot.png', { type: 'image/png' })
    expect(sendEditedImage(source, file)).toBe(true)
    const drafts = useAttachmentDrafts.getState().byConversation.c1 ?? []
    expect(drafts.map((d) => d.name)).toEqual(['shot.png'])
    expect(useReplyDraft.getState().byConversation.c1?.id).toBe('m1')
    expect(useSendPreviewRequest.getState().byConversation.c1).toBe(drafts[0].key)
  })
})

describe('viewer buttons for a sent picture', () => {
  it('a picture has Edit, Forward and Download; forwarding sends just this one', () => {
    wrap(<ImageViewer images={[photo]} currentId="a1" onShow={() => {}} onClose={() => {}} sourceOf={() => source} />)
    expect(screen.getByRole('button', { name: 'Edit this picture and send it' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }))
    expect(forwardProps.current?.messages.map((m) => m.id)).toEqual(['m1'])
    expect(forwardProps.current?.attachmentId).toBe('a1')
  })

  it('a video can be forwarded but not edited; without knowing the message only Download is left', () => {
    const { unmount } = wrap(<ImageViewer images={[clip]} currentId="v1" onShow={() => {}} onClose={() => {}} sourceOf={() => source} />)
    expect(screen.queryByRole('button', { name: 'Edit this picture and send it' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Forward' })).toBeInTheDocument()
    unmount()
    wrap(<ImageViewer images={[photo]} currentId="a1" onShow={() => {}} onClose={() => {}} sourceOf={() => undefined} />)
    expect(screen.queryByRole('button', { name: 'Forward' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit this picture and send it' })).not.toBeInTheDocument()
  })

  it('Edit downloads the original and opens the editor; a failed download says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })))
    wrap(<ImageViewer images={[photo]} currentId="a1" onShow={() => {}} onClose={() => {}} sourceOf={() => source} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit this picture and send it' }))
    expect(await screen.findByText("Couldn't download the picture. Try again later.")).toBeInTheDocument()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['png'], { type: 'image/png' }))))
    fireEvent.click(screen.getByRole('button', { name: 'Edit this picture and send it' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/files/a1'))
  })
})
