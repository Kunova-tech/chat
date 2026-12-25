import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, Message } from '../api/types'
import i18n from '../i18n'
import { useAttachmentDrafts } from './attachmentDrafts'
import { useCopiedImage } from './copiedImage'
import { ChatPeople } from './imageGallery'
import { ImageViewer } from './ImageViewer'
import { sendEditedImage, useSendPreviewRequest, type MediaSource } from './mediaSource'
import type { MemberMap } from './names'
import { reloadQuickEmoji, rememberReaction } from './quickEmoji'
import { useReplyDraft } from './replyDraft'
import { stubViewport } from '../test/media'

// 看大图里的「编辑」「转发」：编辑好的图放进输入框、引用原消息、请输入框打开发图预览；转发只转这一张

vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(() => new Promise(() => {})),
}))

const sent = vi.hoisted(() => [] as unknown[])
vi.mock('./sync', async (original) => ({
  ...(await original<typeof import('./sync')>()),
  send: vi.fn((...args: unknown[]) => {
    sent.push(args)
    return 'x'
  }),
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
const message = {
  id: 'm1', conversationId: 'c1', seq: 7, senderId: 'u2', body: 'look', attachments: [photo], reactions: [], deletedAt: null,
  createdAt: '2026-12-15T09:24:00Z',
} as unknown as Message
const source: MediaSource = { conversationId: 'c1', messageId: 'm1', seq: 7, senderId: 'u2', createdAt: message.createdAt, message }
const people = {
  meId: 'u1',
  members: new Map([['u1', { displayName: 'Ana', avatarUrl: null }], ['u2', { displayName: 'Wang', avatarUrl: null }]]) as MemberMap,
}
const viewer = (a: Attachment, src: MediaSource = source) => (
  <ChatPeople value={people}>
    <ImageViewer images={[a]} currentId={a.id} onShow={() => {}} onClose={() => {}} sourceOf={() => src} />
  </ChatPeople>
)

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
  sent.length = 0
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

describe('viewer for a sent picture on a phone (like Messenger)', () => {
  beforeEach(() => stubViewport(true))

  it('shows who sent it and when, Edit at the top, Forward, Save and Download below; forwarding sends just this one', () => {
    wrap(viewer(photo))
    const bar = document.querySelector<HTMLElement>('.viewer-bar')!
    expect(within(bar).getByText('Wang')).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Back' })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Edit this picture and send it' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save to My files' })).toBeInTheDocument()
    // 别人发的：没有删除
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }))
    expect(forwardProps.current?.messages.map((m) => m.id)).toEqual(['m1'])
    expect(forwardProps.current?.attachmentId).toBe('a1')
  })

  it('holding a finger on the picture opens Copy image / Download; Copy image remembers it and says so', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      useCopiedImage.getState().clear()
      wrap(viewer(photo))
      const img = document.querySelector<HTMLImageElement>('.viewer-slide.is-current img')!
      fireEvent.pointerDown(img, { pointerId: 1, clientX: 100, clientY: 100, button: 0, pointerType: 'touch' })
      act(() => vi.advanceTimersByTime(399))
      expect(screen.queryByRole('button', { name: 'Copy image' })).not.toBeInTheDocument()
      act(() => vi.advanceTimersByTime(1))
      fireEvent.pointerUp(img, { pointerId: 1, clientX: 100, clientY: 100, pointerType: 'touch' })
      const sheet = screen.getByRole('dialog', { name: 'Picture actions' })
      // 松手跟来的那一下点在面板外面：不能又把它关了
      fireEvent.click(sheet)
      expect(within(sheet).getByRole('link', { name: 'Download' })).toBeInTheDocument()
      fireEvent.click(within(sheet).getByRole('button', { name: 'Copy image' }))
      expect(useCopiedImage.getState().image?.id).toBe('a1')
      expect(screen.getByText('Image copied')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a phone that sends no click after a long press: the next tap outside still closes the sheet', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      wrap(viewer(photo))
      const img = document.querySelector<HTMLImageElement>('.viewer-slide.is-current img')!
      fireEvent.pointerDown(img, { pointerId: 1, clientX: 100, clientY: 100, button: 0, pointerType: 'touch' })
      act(() => vi.advanceTimersByTime(400))
      fireEvent.pointerUp(img, { pointerId: 1, clientX: 100, clientY: 100, pointerType: 'touch' })
      act(() => vi.advanceTimersByTime(400))
      fireEvent.click(screen.getByRole('dialog', { name: 'Picture actions' }))
      expect(screen.queryByRole('button', { name: 'Copy image' })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a finger that moves (swipe, drag to close) does not open the copy sheet; the browser’s own long-press menu is off', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      wrap(viewer(photo))
      const img = document.querySelector<HTMLImageElement>('.viewer-slide.is-current img')!
      fireEvent.pointerDown(img, { pointerId: 1, clientX: 100, clientY: 100, button: 0, pointerType: 'touch' })
      fireEvent.pointerMove(img, { pointerId: 1, clientX: 100, clientY: 160, pointerType: 'touch' })
      act(() => vi.advanceTimersByTime(600))
      expect(screen.queryByRole('button', { name: 'Copy image' })).not.toBeInTheDocument()
      expect(fireEvent.contextMenu(img)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('narrow window on a computer: the mouse’s right button opens Copy image / Download at the pointer', () => {
    wrap(viewer(photo))
    const img = document.querySelector<HTMLImageElement>('.viewer-slide.is-current img')!
    fireEvent.pointerDown(img, { pointerId: 1, clientX: 40, clientY: 40, button: 2, pointerType: 'mouse' })
    expect(fireEvent.contextMenu(img, { clientX: 40, clientY: 40 })).toBe(false)
    const menu = screen.getByRole('menu')
    expect(menu.closest('dialog.viewer')).not.toBeNull()
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Copy image', 'Download'])
  })

  it('with the bars tapped away, the menu brings them back: “Image copied” is written there', () => {
    // performance：两下点得太近会算双击
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      wrap(viewer(photo))
      const dialog = document.querySelector('dialog.viewer')!
      const img = document.querySelector<HTMLImageElement>('.viewer-slide.is-current img')!
      const at = { pointerId: 1, clientX: 40, clientY: 40 }
      const tapAway = () => {
        fireEvent.pointerDown(img, { ...at, button: 0, pointerType: 'mouse' })
        fireEvent.pointerUp(img, { ...at, pointerType: 'mouse' })
        act(() => vi.advanceTimersByTime(400))
        expect(dialog).toHaveClass('is-bare')
      }
      tapAway()
      fireEvent.pointerDown(img, { ...at, button: 2, pointerType: 'mouse' })
      fireEvent.contextMenu(img, at)
      expect(dialog).not.toHaveClass('is-bare')
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
      tapAway()
      fireEvent.keyDown(dialog, { key: 'c', ctrlKey: true })
      expect(dialog).not.toHaveClass('is-bare')
      tapAway()
      fireEvent.pointerDown(img, { ...at, button: 0, pointerType: 'touch' })
      act(() => vi.advanceTimersByTime(400))
      expect(dialog).not.toHaveClass('is-bare')
    } finally {
      vi.useRealTimers()
    }
  })

  it('the quick reactions beside the reply box are the ones I used last', () => {
    localStorage.removeItem('chat:quick-emoji')
    reloadQuickEmoji()
    const shown = () => screen.getAllByRole('button', { name: /^React with/ }).map((b) => b.getAttribute('aria-label'))
    const first = wrap(viewer(photo))
    expect(shown()).toEqual(['React with 👍', 'React with ❤️', 'React with 😆'])
    rememberReaction('🔥')
    first.unmount()
    wrap(viewer(photo))
    expect(shown()).toEqual(['React with 🔥', 'React with 👍', 'React with ❤️'])
    localStorage.removeItem('chat:quick-emoji')
    reloadQuickEmoji()
  })

  it('a reply typed under the picture goes out quoting that message; quick reactions are right there', () => {
    wrap(viewer(photo))
    const box = screen.getByRole('textbox', { name: 'Reply…' })
    expect(screen.getByRole('button', { name: 'React with 👍' })).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'nice' } })
    // 打了字：表情换成发送
    expect(screen.queryByRole('button', { name: 'React with 👍' })).not.toBeInTheDocument()
    fireEvent.submit(box.closest('form')!)
    expect(sent).toEqual([['c1', expect.objectContaining({ body: 'nice', replyToId: 'm1' })]])
    expect(box).toHaveValue('')
    expect(screen.getByRole('status')).toHaveTextContent('Reply sent')
  })

  it('my own picture can be deleted from the viewer', () => {
    const mine = { ...message, senderId: 'u1' } as Message
    wrap(viewer(photo, { ...source, senderId: 'u1', message: mine }))
    expect(within(document.querySelector<HTMLElement>('.viewer-bar')!).getByText('You')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('a video can be forwarded but not edited; without knowing the message only Download is left', () => {
    const { unmount } = wrap(viewer(clip))
    expect(screen.queryByRole('button', { name: 'Edit this picture and send it' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Forward' })).toBeInTheDocument()
    unmount()
    wrap(<ImageViewer images={[photo]} currentId="a1" onShow={() => {}} onClose={() => {}} sourceOf={() => undefined} />)
    expect(screen.queryByRole('button', { name: 'Forward' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Reply…' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit this picture and send it' })).not.toBeInTheDocument()
  })

  it('Edit downloads the original and opens the editor; a failed download says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })))
    wrap(viewer(photo))
    fireEvent.click(screen.getByRole('button', { name: 'Edit this picture and send it' }))
    expect(await screen.findByText("Couldn't download the picture. Try again later.")).toBeInTheDocument()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['png'], { type: 'image/png' }))))
    fireEvent.click(screen.getByRole('button', { name: 'Edit this picture and send it' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/files/a1'))
    // 编辑器铺满整个窗口（像看图换成了编辑），不是再浮一个框在看图上面
    await waitFor(() => expect(document.querySelector('.image-editor-dialog')).toHaveClass('is-full'))
  })

  it('Esc in the editor closes only the editor; arrow keys there do not page the viewer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['png'], { type: 'image/png' }))))
    const onClose = vi.fn()
    const onShow = vi.fn()
    const other = { ...photo, id: 'a2', fileName: 'b.png' }
    wrap(
      <ChatPeople value={people}>
        <ImageViewer images={[photo, other]} currentId={photo.id} onShow={onShow} onClose={onClose} sourceOf={() => source} />
      </ChatPeople>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit this picture and send it' }))
    await waitFor(() => expect(document.querySelector('.image-editor-dialog')).not.toBeNull())
    const editor = document.querySelector<HTMLDialogElement>('.image-editor-dialog')!
    fireEvent.keyDown(editor, { key: 'ArrowRight' })
    expect(onShow).not.toHaveBeenCalled()
    // 浏览器按 Esc：先发 cancel，没拦就关掉弹窗、发 close
    fireEvent(editor, new Event('cancel', { cancelable: true }))
    fireEvent(editor, new Event('close'))
    await waitFor(() => expect(document.querySelector('.image-editor-dialog')).toBeNull())
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Photos and videos' })).toBeInTheDocument()
  })
})

describe('viewer for a sent picture on a computer (like WhatsApp Web)', () => {
  beforeEach(() => stubViewport(false))

  it('has the sender on the left and a row of icons on the right; below, only the thumbnails', () => {
    wrap(viewer(photo))
    const bar = document.querySelector<HTMLElement>('.viewer-bar')!
    expect(within(bar).getByText('Wang')).toBeInTheDocument()
    const tools = within(bar).getByRole('toolbar', { name: 'Picture actions' })
    for (const name of ['Zoom in', 'Zoom out', 'Edit this picture and send it', 'Reply', 'Add reaction', 'Forward', 'Save to My files', 'Close']) {
      expect(within(tools).getByRole('button', { name })).toBeInTheDocument()
    }
    expect(within(tools).getByRole('link', { name: 'Download' })).toBeInTheDocument()
    // 别人发的：没有删除；不在看图里打字回复
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Reply…' })).not.toBeInTheDocument()
    fireEvent.click(within(tools).getByRole('button', { name: 'Forward' }))
    expect(forwardProps.current?.attachmentId).toBe('a1')
  })

  it('Reply closes the viewer and quotes the message above the composer', () => {
    const onClose = vi.fn()
    wrap(
      <ChatPeople value={people}>
        <ImageViewer images={[photo]} currentId="a1" onShow={() => {}} onClose={onClose} sourceOf={() => source} />
      </ChatPeople>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    expect(useReplyDraft.getState().byConversation.c1?.id).toBe('m1')
    expect(onClose).toHaveBeenCalled()
  })

  /** 能写剪贴板的浏览器：记下写了几次，原图下载回来是一张 PNG */
  function stubClipboard() {
    const png = new Blob(['x'], { type: 'image/png' })
    const write = vi.fn(async (items: { data: Record<string, Promise<Blob>> }[]) => {
      expect(await items[0].data['image/png']).toBe(png)
    })
    vi.stubGlobal('ClipboardItem', class {
      data: Record<string, Promise<Blob>>
      constructor(data: Record<string, Promise<Blob>>) {
        this.data = data
      }
    })
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write } })
    const fetchMock = vi.fn(async () => new Response(png))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(Response.prototype, 'blob').mockResolvedValue(png)
    return { write, fetchMock }
  }

  it('right-clicking the picture opens Copy image / Download inside the viewer; Copy image copies the original', async () => {
    const { write, fetchMock } = stubClipboard()
    wrap(viewer(photo))
    const img = document.querySelector<HTMLImageElement>('.viewer-slide.is-current img')!
    expect(fireEvent.contextMenu(img, { clientX: 40, clientY: 40 })).toBe(false)
    const menu = screen.getByRole('menu')
    // 挂在看图的弹窗里：挂到 body 会被打开的弹窗盖住
    expect(menu.closest('dialog.viewer')).not.toBeNull()
    expect(within(menu).getByRole('menuitem', { name: 'Download' })).toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Copy image' }))
    expect(await screen.findByText('Image copied')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/files/a1', { credentials: 'same-origin' })
    expect(write).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('Copy image is also in the top bar and on Ctrl+C', async () => {
    const { write } = stubClipboard()
    wrap(viewer(photo))
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Picture actions' })).getByRole('button', { name: 'Copy image' }))
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(document.querySelector('.viewer-stage')!, { key: 'c', ctrlKey: true })
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
  })

  it('a video has no Copy image', () => {
    wrap(viewer(clip))
    expect(screen.queryByRole('button', { name: 'Copy image' })).not.toBeInTheDocument()
  })

  it('right-click also works on the black beside the picture; pressing the black then only closes the menu', () => {
    const onClose = vi.fn()
    wrap(
      <ChatPeople value={people}>
        <ImageViewer images={[photo]} currentId="a1" onShow={() => {}} onClose={onClose} sourceOf={() => source} />
      </ChatPeople>,
    )
    const stage = document.querySelector('.viewer-stage')!
    expect(fireEvent.contextMenu(stage, { clientX: 5, clientY: 5 })).toBe(false)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 5, clientY: 5, button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 5, clientY: 5, pointerType: 'mouse' })
    fireEvent.click(stage)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('arrow keys do not turn the page under an open menu', () => {
    const other = { ...photo, id: 'a2', fileName: 'next.png' }
    const onShow = vi.fn()
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), media: query, addEventListener() {}, removeEventListener() {} }))
    wrap(
      <ChatPeople value={people}>
        <ImageViewer images={[photo, other]} currentId="a1" onShow={onShow} onClose={() => {}} sourceOf={() => source} />
      </ChatPeople>,
    )
    fireEvent.contextMenu(document.querySelector('.viewer-slide.is-current img')!, { clientX: 40, clientY: 40 })
    fireEvent.keyDown(within(screen.getByRole('menu')).getAllByRole('menuitem')[0], { key: 'ArrowRight' })
    expect(onShow).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.keyDown(document.querySelector('.viewer-stage')!, { key: 'ArrowRight' })
    expect(onShow).toHaveBeenCalledWith('a2')
  })

  it('the menu gives the focus back to the viewer, so the arrow keys and Ctrl+C keep working', () => {
    wrap(viewer(photo))
    const dialog = document.querySelector<HTMLElement>('dialog.viewer')!
    const img = document.querySelector('.viewer-slide.is-current img')!
    fireEvent.contextMenu(img, { clientX: 40, clientY: 40 })
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('the smiley opens quick reactions; my own picture can be deleted', () => {
    const mine = { ...message, senderId: 'u1' } as Message
    wrap(viewer(photo, { ...source, senderId: 'u1', message: mine }))
    fireEvent.click(screen.getByRole('button', { name: 'Add reaction' }))
    expect(screen.getByRole('button', { name: 'React with 👍' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More emoji' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })
})
