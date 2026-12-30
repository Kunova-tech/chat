import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Attachment, Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { AttachmentList } from './Attachments'
import { useAttachmentDrafts } from './attachmentDrafts'
import { Composer } from './Composer'
import { useEditDraft } from './editDraft'
import { IMAGE_MARK as M, alignMarks, bodyToSend, plainText, removeMark } from './inlineImages'
import type { MemberMap } from './names'
import { COPIED_IMAGE_TTL, useCopiedImage } from './copiedImage'
import { useReplyDraft } from './replyDraft'
import { send } from './sync'
import { textDrafts } from './textDrafts'

vi.mock('./sync', () => ({ send: vi.fn(), edit: vi.fn(async () => {}) }))
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  // 上传立刻成功；图片就是图片
  uploadFile: vi.fn(async (_c: string, file: File) => ({
    id: `id-${file.name}`,
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    width: null,
    height: null,
    image: file.type.startsWith('image/'),
    thumbnail: false,
  })),
}))

describe('inline image marks', () => {
  it('tidies the body before sending', () => {
    // 图片前后的换行去掉；图都在前、字在最下面的不用记位置（没记的图显示在字上面）；只有图没有字时正文为空
    expect(bodyToSend(`第一段${M}\n第二段\n${M}\n第三段\n`)).toBe(`第一段${M}第二段${M}第三段`)
    expect(bodyToSend(`第一段${M}${M}\n`)).toBe(`第一段${M}${M}`)
    expect(bodyToSend(`${M}${M}\n文字`)).toBe('文字')
    expect(bodyToSend(` ${M}\n${M} `)).toBe('')
    expect(bodyToSend('  只有字  ')).toBe('只有字')
  })

  it('keeps marks in step with the images', () => {
    expect(alignMarks('a', 2)).toBe(`${M}${M}a`)
    expect(alignMarks(`a${M}b`, 2)).toBe(`a${M}b${M}`)
    expect(alignMarks(`a${M}b${M}c`, 1)).toBe(`a${M}bc`)
    expect(removeMark(`a${M}b${M}c`, 1)).toBe(`a${M}bc`)
    expect(plainText(`看这个${M}还有${M}`)).toBe('看这个 还有')
  })
})

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])
const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" autoFocus={false} />
    </QueryClientProvider>,
  )
}

const boxes = () => screen.getAllByRole('combobox', { name: '发消息给 王芳' }) as HTMLTextAreaElement[]
const png = (name: string) => new File([new Uint8Array(8)], name, { type: 'image/png' })
/** 粘贴一张图：会打开发图预览（像 WhatsApp），这里关掉它回到输入框（图和字都留着） */
const paste = (el: HTMLTextAreaElement, file: File) => {
  pasteOnly(el, file)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }))
}
const pasteOnly = (el: HTMLTextAreaElement, file: File) =>
  fireEvent.paste(el, { clipboardData: { files: [file], types: ['Files'] } })
const typeIn = (el: HTMLTextAreaElement, value: string) => fireEvent.change(el, { target: { value } })

describe('images inside the composer (like Teams)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    useAttachmentDrafts.setState({ byConversation: {} })
    useEditDraft.setState({ byConversation: {} })
    useReplyDraft.setState({ byConversation: {} })
    textDrafts.set('c1', '')
  })

  it('pasted images show in the box between the lines and go out as one message in that order', async () => {
    setup()
    typeIn(boxes()[0], '第一段')
    paste(boxes()[0], png('a.png'))
    // 图片预览在框里、在字的上面，光标在最下面的字后面
    expect(screen.getByRole('img', { name: 'a.png' })).toBeInTheDocument()
    expect(boxes().map((b) => b.value)).toEqual(['', '第一段'])
    expect(boxes()[1]).toHaveFocus()
    expect(boxes()[1].selectionStart).toBe(3)
    paste(boxes()[1], png('b.png'))
    expect(boxes().map((b) => b.value)).toEqual(['', '第一段', ''])
    expect(boxes()[2]).toHaveFocus()
    typeIn(boxes()[2], '第二段')
    // 别的文件不夹在字中间，还是上方的卡片
    expect(screen.queryByRole('list', { name: /个文件/ })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
    fireEvent.keyDown(boxes()[2], { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({
      body: `${M}第一段${M}第二段`,
      attachments: [expect.objectContaining({ id: 'id-a.png' }), expect.objectContaining({ id: 'id-b.png' })],
    }))
    expect(boxes()).toHaveLength(1)
    expect(boxes()[0].value).toBe('')
  })

  it('an image alone is an ordinary image message; Backspace after an image removes it', async () => {
    setup()
    paste(boxes()[0], png('a.png'))
    typeIn(boxes()[1], '说明')
    // 在「说明」前面按退格：删掉图片，字接回前一段
    boxes()[1].setSelectionRange(0, 0)
    fireEvent.keyDown(boxes()[1], { key: 'Backspace' })
    expect(screen.queryByRole('img', { name: 'a.png' })).not.toBeInTheDocument()
    expect(boxes()).toHaveLength(1)
    expect(boxes()[0].value).toBe('说明')
    expect(useAttachmentDrafts.getState().byConversation.c1).toEqual([])

    paste(boxes()[0], png('b.png'))
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }))
    })
    // 图放在字的上面：发出去就是图和它下面的说明
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({ body: '说明' }))
  })

  it('pasting a picture opens the send preview: the words typed are the caption, Enter sends them together', async () => {
    setup()
    typeIn(boxes()[0], '看这里')
    pasteOnly(boxes()[0], png('a.png'))
    const preview = screen.getByRole('dialog')
    const caption = within(preview).getByRole('textbox', { name: '添加说明…' })
    expect(caption).toHaveValue('看这里')
    // 光标在打过的字后面，接着写
    expect(caption).toHaveFocus()
    expect((caption as HTMLTextAreaElement).selectionStart).toBe(3)
    // 顶栏直接排开编辑工具
    expect(within(preview).getByRole('button', { name: '画笔' })).toBeInTheDocument()
    fireEvent.change(caption, { target: { value: '看这里，第三行' } })
    await waitFor(() => expect(within(preview).getByRole('button', { name: '发送' })).toBeEnabled())
    fireEvent.keyDown(caption, { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({
      body: '看这里，第三行',
      attachments: [expect.objectContaining({ id: 'id-a.png' })],
    }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('typing stays at the bottom: two pictures pasted, the preview closed, the words go below both and are the caption of the set', async () => {
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    // 预览里接着粘第二张，再关掉
    fireEvent.paste(within(screen.getByRole('dialog')).getByRole('textbox', { name: '添加说明…' }), { clipboardData: { files: [png('b.png')], types: ['Files'] } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }))
    expect(boxes()).toHaveLength(3)
    expect(boxes()[2]).toHaveFocus()
    typeIn(boxes()[2], '这两张')
    await waitFor(() => expect(useAttachmentDrafts.getState().byConversation.c1?.every((d) => d.status === 'done')).toBe(true))
    fireEvent.keyDown(boxes()[2], { key: 'Enter' })
    expect(vi.mocked(send).mock.calls.map(([, m]) => [m.body, m.attachments?.length])).toEqual([['这两张', 2]])
  })

  it('each pasted picture has its own caption: turning to another shows its own words, and they go out one by one', async () => {
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    const caption = () => within(screen.getByRole('dialog')).getByRole('textbox', { name: '添加说明…' })
    fireEvent.change(caption(), { target: { value: '第一张' } })
    fireEvent.paste(caption(), { clipboardData: { files: [png('b.png')], types: ['Files'] } })
    // 新粘的那张是空的，光标已经在说明框里
    expect(caption()).toHaveValue('')
    expect(caption()).toHaveFocus()
    fireEvent.change(caption(), { target: { value: '第二张' } })
    fireEvent.paste(caption(), { clipboardData: { files: [png('c.png')], types: ['Files'] } })
    expect(caption()).toHaveValue('')
    // 翻回第一张：还是它自己的，光标跟过来
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '查看大图：a.png' }))
    expect(caption()).toHaveValue('第一张')
    expect(caption()).toHaveFocus()
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: '发送' })).toBeEnabled())
    await waitFor(() => expect(useAttachmentDrafts.getState().byConversation.c1?.every((d) => d.status === 'done')).toBe(true))
    fireEvent.keyDown(caption(), { key: 'Enter' })
    expect(vi.mocked(send).mock.calls.map(([, m]) => [m.body, m.attachments?.map((a) => a.fileName)])).toEqual([
      ['第一张', ['a.png']], ['第二张', ['b.png']], ['', ['c.png']],
    ])
    expect(useAttachmentDrafts.getState().byConversation.c1).toEqual([])
    expect(boxes()[0].value).toBe('')
  })

  it('@ in a caption lists people: arrows, Enter or a click choose, Esc closes only the list; each message mentions only who is in it', async () => {
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    const viewer = () => within(screen.getByRole('dialog'))
    const caption = () => viewer().getByRole<HTMLTextAreaElement>('textbox', { name: '添加说明…' })
    const people = () => screen.queryByRole('listbox', { name: '@ 某人' })
    fireEvent.change(caption(), { target: { value: '@' } })
    // 只出一份，在预览里（底下的输入框不跟着出）
    expect(screen.getAllByRole('listbox')).toEqual([people()])
    expect(viewer().getByRole('option', { name: /王芳/ })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(caption(), { key: 'Escape' })
    expect(people()).toBeNull()
    expect(caption()).toHaveValue('@')
    // 接着打又出来；回车是选人，不是发送
    fireEvent.change(caption(), { target: { value: '看 @王' } })
    fireEvent.keyDown(caption(), { key: 'Enter' })
    expect(send).not.toHaveBeenCalled()
    expect(caption()).toHaveValue('看 @王芳 ')
    expect(caption().selectionStart).toBe('看 @王芳 '.length)
    expect(people()).toBeNull()
    // 第二张没 @ 人：没有这个名字的不出名单
    fireEvent.paste(caption(), { clipboardData: { files: [png('b.png')], types: ['Files'] } })
    fireEvent.change(caption(), { target: { value: '@没有这个人' } })
    expect(people()).toBeNull()
    await waitFor(() => expect(useAttachmentDrafts.getState().byConversation.c1?.every((d) => d.status === 'done')).toBe(true))
    fireEvent.keyDown(caption(), { key: 'Enter' })
    expect(vi.mocked(send).mock.calls.map(([, m]) => [m.body, m.mentionIds])).toEqual([['看 @王芳', ['u2']], ['@没有这个人', []]])
  })

  it('a person picked in a caption still counts after closing the preview and sending from the box', async () => {
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    const viewer = within(screen.getByRole('dialog'))
    fireEvent.change(viewer.getByRole('textbox', { name: '添加说明…' }), { target: { value: '@' } })
    fireEvent.mouseDown(viewer.getByRole('option', { name: /王芳/ }))
    fireEvent.click(viewer.getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(useAttachmentDrafts.getState().byConversation.c1?.every((d) => d.status === 'done')).toBe(true))
    fireEvent.keyDown(boxes().at(-1)!, { key: 'Enter' })
    expect(vi.mocked(send).mock.calls.map(([, m]) => [m.body, m.mentionIds])).toEqual([['@王芳', ['u2']]])
  })

  it('the click or key that opened the preview never sends: a held Enter and the second click of a double click are ignored', async () => {
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    const preview = screen.getByRole('dialog')
    const caption = within(preview).getByRole('textbox', { name: '添加说明…' })
    const sendButton = within(preview).getByRole('button', { name: '发送' })
    await waitFor(() => expect(sendButton).toBeEnabled())
    // 按着回车打开的：没松开之前一直来的都不算，也不会在说明里换行
    expect(fireEvent.keyDown(caption, { key: 'Enter', repeat: true })).toBe(false)
    const clickAfter = (ms: number) => {
      const click = createEvent.click(sendButton, { detail: 1 })
      Object.defineProperty(click, 'timeStamp', { value: performance.now() + ms })
      fireEvent(sendButton, click)
    }
    clickAfter(0)
    expect(send).not.toHaveBeenCalled()
    clickAfter(501)
    expect(send).toHaveBeenCalledTimes(1)
  })

  // 以前焦点落在顶栏的按钮上：接着打的字全丢了，回车按到的是那个按钮
  it('the cursor is in the caption as soon as the preview opens; arrows page the pictures while it is empty', async () => {
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    const caption = within(screen.getByRole('dialog')).getByRole('textbox', { name: '添加说明…' })
    expect(caption).toHaveFocus()
    fireEvent.paste(caption, { clipboardData: { files: [png('b.png')], types: ['Files'] } })
    const shown = (name: string) => within(screen.getByRole('dialog')).queryByRole('img', { name })
    expect(shown('b.png')).toBeInTheDocument()
    fireEvent.keyDown(caption, { key: 'ArrowLeft' })
    await waitFor(() => expect(shown('a.png')).toBeInTheDocument())
    expect(shown('b.png')).not.toBeInTheDocument()
    // 写了字以后，左右键是移光标
    fireEvent.change(caption, { target: { value: '说明' } })
    fireEvent.keyDown(caption, { key: 'ArrowRight' })
    expect(shown('a.png')).toBeInTheDocument()
  })

  it('on a phone the preview does not grab the caption: the keyboard would cover the picture', () => {
    stubViewport(true)
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    expect(within(screen.getByRole('dialog')).getByRole('textbox', { name: '添加说明…' })).not.toHaveFocus()
  })

  it('a narrow window on a computer has a real keyboard: the cursor is in the caption, and back in the box afterwards', async () => {
    stubViewport(true, { mouse: true })
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    const preview = screen.getByRole('dialog')
    expect(within(preview).getByRole('textbox', { name: '添加说明…' })).toHaveFocus()
    fireEvent.click(within(preview).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(boxes()).toContain(document.activeElement))
  })

  it('Ctrl+V with the send preview open adds the next picture there (wherever the focus is); pasted words still go in the caption', async () => {
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    const preview = screen.getByRole('dialog')
    // 焦点在关闭键上（预览刚打开时）也接得住
    fireEvent.paste(within(preview).getByRole('button', { name: '关闭' }), { clipboardData: { files: [png('b.png')], types: ['Files'] } })
    expect(useAttachmentDrafts.getState().byConversation.c1?.map((d) => d.name)).toEqual(['a.png', 'b.png'])
    // 翻到新粘的那张
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'b.png' })).toBeInTheDocument()
    const caption = within(screen.getByRole('dialog')).getByRole('textbox', { name: '添加说明…' })
    expect(fireEvent.paste(caption, { clipboardData: { files: [], types: ['text/plain'] } })).toBe(true)
    expect(useAttachmentDrafts.getState().byConversation.c1).toHaveLength(2)
  })

  it('closing the send preview puts the cursor back in the box, so Enter right away sends the picture alone', async () => {
    // 像真的模态弹窗：弹窗开着时外面的东西拿不到焦点
    const focus = HTMLElement.prototype.focus
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      const open = [...document.querySelectorAll('dialog')].find((d) => d.open)
      if (open && !open.contains(this)) return
      focus.call(this, options)
    })
    setup()
    pasteOnly(boxes()[0], png('a.png'))
    // 粘贴后排着的那一帧（把光标放回输入框）在浏览器里预览开着时就跑了，被弹窗挡住：先让它跑掉
    await act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))))
    // 浏览器打开模态弹窗时焦点进到弹窗里
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' })
    act(() => close.focus())
    fireEvent.click(close)
    const box = boxes().at(-1)!
    await waitFor(() => expect(boxes()).toContain(document.activeElement))
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
    fireEvent.keyDown(document.activeElement ?? box, { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({ body: '', attachments: [expect.objectContaining({ id: 'id-a.png' })] }))
  })

  it('on a computer the send preview and the editor cover only the chat (under its title), like WhatsApp, not the whole window', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(meKey, me)
    const { container } = render(
      <QueryClientProvider client={client}>
        <div className="convo">
          <header className="convo-head">王芳</header>
          <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" autoFocus={false} />
        </div>
      </QueryClientProvider>,
    )
    const rect = (left: number, top: number, width: number, height: number) => () =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
    container.querySelector<HTMLElement>('.convo')!.getBoundingClientRect = rect(300, 0, 900, 800)
    container.querySelector<HTMLElement>('.convo-head')!.getBoundingClientRect = rect(300, 0, 900, 60)
    pasteOnly(boxes()[0], png('a.png'))
    const preview = screen.getByRole('dialog')
    expect(preview).toHaveClass('is-pane')
    expect(preview.style.top).toBe('60px')
    expect(preview.style.left).toBe('300px')
    expect(preview.style.width).toBe('900px')
    expect(preview.style.height).toBe('740px')
    // 点顶栏的工具：编辑器铺在同一块地方（像预览换成了编辑），不是再弹一个框
    fireEvent.click(within(preview).getByRole('button', { name: '画笔' }))
    await waitFor(() => expect(document.querySelector('.image-editor-dialog')).toHaveClass('is-pane'))
    const editor = document.querySelector<HTMLElement>('.image-editor-dialog')!
    expect([editor.style.top, editor.style.left, editor.style.width, editor.style.height]).toEqual(['60px', '300px', '900px', '740px'])
  })
})

const image = (id: string): Attachment => ({
  id, fileName: `${id}.png`, mimeType: 'image/png', size: 10, width: 10, height: 10, image: true, thumbnail: false,
}) as Attachment

describe('a message with images between its lines', () => {
  it('shows text and images in the order they were written; extra files stay below', () => {
    const doc: Attachment = { ...image('doc'), fileName: 'doc.pdf', mimeType: 'application/pdf', image: false }
    const { container } = render(
      <div className="msg-body">
        <AttachmentList attachments={[image('a'), image('b'), doc]} body={`看这个${M}还有这个${M}完`} renderText={(t) => t} />
      </div>,
    )
    const order = [...container.querySelectorAll('.msg-inline > *')].map((el) =>
      el.classList.contains('msg-inline-text') ? el.textContent : el.getAttribute('aria-label'))
    expect(order).toEqual(['看这个', '查看大图：a.png', '还有这个', '查看大图：b.png', '完'])
    expect(screen.getByText('doc.pdf')).toBeInTheDocument()
  })
})

describe('photos on a phone: a row of small tiles above the box', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(true)
    vi.clearAllMocks()
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    useAttachmentDrafts.setState({ byConversation: {} })
    useEditDraft.setState({ byConversation: {} })
    useReplyDraft.setState({ byConversation: {} })
    textDrafts.set('c1', '')
  })

  it('pasted photos go to the row, the box keeps only the words, and they go out together', async () => {
    setup()
    typeIn(boxes()[0], '看这两张')
    paste(boxes()[0], png('a.png'))
    paste(boxes()[0], png('b.png'))
    // 字框还是一个，里面只有字
    expect(boxes()).toHaveLength(1)
    expect(boxes()[0].value).toBe('看这两张')
    const row = screen.getByRole('list', { name: '2 张照片' })
    expect(row.querySelectorAll('.composer-photo')).toHaveLength(2)

    // × 去掉一张
    fireEvent.click(screen.getByRole('button', { name: '移除 b.png' }))
    expect(screen.getByRole('list', { name: '1 张照片' })).toBeInTheDocument()

    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({
      body: '看这两张',
      attachments: [expect.objectContaining({ fileName: 'a.png' })],
    }))
    expect(screen.queryByRole('list', { name: /张照片/ })).not.toBeInTheDocument()
  })

  it('a draft written on a computer with photos between the lines shows as words plus the row', () => {
    textDrafts.set('c1', `第一段${M}第二段`)
    act(() => {
      useAttachmentDrafts.setState({ byConversation: { c1: [{
        key: 'k1', name: 'a.png', type: 'image/png', size: 8, progress: 1, status: 'done', previewUrl: 'blob:preview',
      } as never] } })
    })
    setup()
    expect(boxes()).toHaveLength(1)
    expect(boxes()[0].value).toBe('第一段\n第二段')
    expect(screen.getByRole('list', { name: '1 张照片' })).toBeInTheDocument()
  })
})

describe('pasting an image copied in the chat on a phone', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.clearAllMocks()
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    useAttachmentDrafts.setState({ byConversation: {} })
    useEditDraft.setState({ byConversation: {} })
    useReplyDraft.setState({ byConversation: {} })
    textDrafts.set('c1', '')
    useCopiedImage.getState().remember({ id: 'f9', fileName: '猫.png', mimeType: 'image/png', thumbnail: true })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob([new Uint8Array(8)], { type: 'image/png' }))))
  })

  // 安卓输入框剪贴板里只有图片时长按不给「粘贴」：输入框上方给一条，点了像粘贴一样放进来
  it('offers the copied image above the box and adds it when tapped', async () => {
    stubViewport(true)
    setup()
    fireEvent.click(screen.getByRole('button', { name: '粘贴刚复制的图片' }))
    await waitFor(() => expect(useAttachmentDrafts.getState().byConversation.c1).toHaveLength(1))
    expect(useAttachmentDrafts.getState().byConversation.c1[0].name).toBe('猫.png')
    expect(fetch).toHaveBeenCalledWith('/api/files/f9', expect.anything())
    expect(useCopiedImage.getState().image).toBeNull()
  })

  it('can be dismissed, and is gone after two minutes', () => {
    stubViewport(true)
    setup()
    fireEvent.click(screen.getByRole('button', { name: '不粘贴' }))
    expect(screen.queryByRole('button', { name: '粘贴刚复制的图片' })).toBeNull()

    act(() => useCopiedImage.setState({ image: { id: 'f9', fileName: '猫.png', mimeType: 'image/png', thumbnail: true, at: Date.now() - COPIED_IMAGE_TTL } }))
    expect(screen.queryByRole('button', { name: '粘贴刚复制的图片' })).toBeNull()
  })

  it('is not shown on a computer, where Ctrl V works', () => {
    stubViewport(false)
    setup()
    expect(screen.queryByRole('button', { name: '粘贴刚复制的图片' })).toBeNull()
  })
})
