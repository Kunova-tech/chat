import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileQuote, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { useFileQuoteDraft } from './fileQuoteDraft'
import { openedAs, quotePlace } from './openFile'
import { useMessageStore } from './messageStore'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const attachment = (id: string, fileName: string, mimeType: string, size = 2048) =>
  ({ id, fileName, mimeType, size, image: false, thumbnail: false }) as Message['attachments'][number]
const book = attachment('f1', '补货.xlsx', XLSX)

const message = (id: string, seq: number, patch: Partial<Message> = {}): Message => ({
  id, conversationId: 'g1', seq, updatedSeq: seq, senderId: 'u2', clientMsgId: id, body: '', replyToId: null, replyTo: null, mentionIds: [],
  mentionsAll: false, reactions: [], attachments: [], editedAt: null, deletedAt: null, createdAt: '2026-12-28T08:00:00Z', ...patch,
}) as Message

function open(messages: Message[], sheets: { status: number; body?: unknown }, history?: () => object) {
  const sent: Record<string, unknown>[] = []
  const chat = {
    id: 'g1', teamId: null, type: 'group', name: '门店', topic: null, isPrivate: true, isDefault: false, lastSeq: 9, lastReadSeq: 9, unreadCount: 0,
    lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false, pinPosition: null, recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone',
  }
  renderAt('/chat/c/g1', (url: string, init?: RequestInit) => {
    if (url === '/api/me') return { status: 200, body: { id: 'u1', email: 'a@k.example', displayName: 'Ana', companyName: 'K', role: 'employee', locale: 'zh-CN', theme: 'system', policyAccepted: true, avatarUrl: null } }
    if (url === '/api/auth/csrf' || url.includes('/calls/active')) return { status: 204 }
    if (url === '/api/teams' || url.startsWith('/api/calendar')) return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [chat] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url.startsWith('/api/files/f1/sheets')) {
      sheetUrls.push(url)
      return sheets
    }
    if (url === '/api/files/f1/versions' && history) return { status: 200, body: history() }
    if (url === '/api/files/f1/editor') return { status: 200, body: { url: 'https://office.k.example', config: { token: 'signed' } } }
    if (url.includes('/messages') && init?.method === 'POST') {
      const body = JSON.parse(init.body as string) as Record<string, unknown>
      sent.push(body)
      return { status: 201, body: message('m9', 9, { senderId: 'u1', body: body.body as string, clientMsgId: body.clientMsgId as string }) }
    }
    if (url.includes('/messages')) return { status: 200, body: { messages, hasMore: false, syncSeq: 8 } }
    return { status: 404, body: { code: 'unknown' } }
  })
  return sent
}

const sheetUrls: string[] = []

const WORKBOOK = {
  styles: [{ al: 'right' }],
  sheets: [
    { name: '明细', cols: [], rows: [{ r: 1, c: [[0, '品项', -1]] }, { r: 2, c: [[0, '鲜奶', -1], [1, '8', 0]] }], merges: [], hiddenRows: [], cut: false },
    { name: '配送', cols: [], rows: [{ r: 1, c: [[0, '门店', -1]] }], merges: [], hiddenRows: [], cut: false },
  ],
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  sheetUrls.length = 0
  stubViewport(false)
  useMessageStore.setState({ byConversation: {}, pending: {} })
  useFileQuoteDraft.setState({ byConversation: {} })
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  Element.prototype.scrollIntoView = vi.fn()
})

describe('opening files in a chat', () => {
  it('knows which files open as a table, as pages, or not at all', () => {
    expect([['a.XLSX', XLSX], ['a.xls', ''], ['a.docx', ''], ['a', 'application/pdf'], ['a.zip', ''], ['xlsx', '']]
      .map(([fileName, mimeType]) => openedAs({ fileName, mimeType }))).toEqual(['sheet', 'pages', 'pages', 'pages', null, null])
    const t = i18n.t.bind(i18n)
    expect(quotePlace({ attachment: attachment('s', 'a.pptx', ''), page: 3 }, t)).toBe('第 3 张')
    expect(quotePlace({ attachment: null, sheet: '明细', cell: 'C4' }, t)).toBe('明细 · C4')
  })

  it('the card opens the file and the arrow downloads it; quoting a cell sends the place, not the text of the cell', async () => {
    const sent = open([message('m1', 1, { attachments: [book] })], { status: 200, body: WORKBOOK })
    const card = await screen.findByRole('button', { name: '打开 补货.xlsx' })
    expect(screen.getByRole('link', { name: '下载 补货.xlsx' })).toHaveAttribute('href', '/api/files/f1?download=true')
    fireEvent.click(card)
    const pane = await screen.findByRole('region', { name: /补货\.xlsx/ })
    const grid = await within(pane).findByRole('group', { name: /工作表 明细/ })
    fireEvent.keyDown(grid, { key: 'ArrowDown' })
    fireEvent.keyDown(grid, { key: 'ArrowRight' })
    fireEvent.click(within(pane).getByRole('button', { name: '引用 B2' }))
    expect(await screen.findByText('明细 · B2：8')).toBeInTheDocument()

    const box = screen.getByRole('combobox', { name: /发消息/ })
    act(() => {
      box.textContent = '够吗'
      fireEvent.input(box)
      fireEvent.change(box, { target: { value: '够吗' } })
    })
    fireEvent.click(await screen.findByRole('button', { name: '发送' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ body: '够吗', fileQuote: { attachmentId: 'f1', sheet: '明细', cell: 'B2' } })
    expect(sent[0].fileQuote).not.toHaveProperty('text')
    expect(useFileQuoteDraft.getState().byConversation.g1).toBeUndefined()
    fireEvent.click(within(pane).getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('region', { name: /补货\.xlsx/ })).not.toBeInTheDocument()
  })

  it('clicking a quote opens the right sheet and cell; a recalled file only says so', async () => {
    const quote: FileQuote = { attachment: book, messageId: 'm1', senderId: 'u2', sentAt: '2026-12-28T08:00:00Z', sheet: '配送', cell: 'A1', text: '门店' }
    open([message('m2', 2, { body: '看这里', fileQuote: quote }), message('m3', 3, { body: '没了', fileQuote: { attachment: null } })], { status: 200, body: WORKBOOK })
    fireEvent.click(await screen.findByRole('button', { name: /配送 · A1：门店/ }))
    expect(await screen.findByRole('button', { name: '配送' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('引用的文件已撤回').closest('button')).toBeNull()
  })

  const versions = (latest: number, canEdit = true) => ({
    id: 'f1', version: latest, canEdit, canRestore: canEdit,
    versions: Array.from({ length: latest }, (_, i) => ({ number: latest - i, current: i === 0, at: '2026-12-28T09:00:00Z', size: 2048 })),
  })

  it('an old quote opens the latest version at the quoted cell, even when this device only knew an older one', async () => {
    const quote: FileQuote = { attachment: { ...book, version: 2 }, messageId: 'm1', senderId: 'u2', sentAt: '2026-12-28T08:00:00Z', version: 1, sheet: '明细', cell: 'B2', text: '8' }
    open([message('m2', 2, { body: '看这里', fileQuote: quote })], { status: 200, body: WORKBOOK }, () => versions(3))
    fireEvent.click(await screen.findByRole('button', { name: /明细 · B2：8/ }))
    const pane = await screen.findByRole('region', { name: /补货\.xlsx/ })
    expect(await within(pane).findByRole('button', { name: '编辑' })).toBeInTheDocument()
    expect(await within(pane).findByRole('button', { name: '引用 B2' })).toBeInTheDocument()
    expect(within(pane).queryByText(/正在看第/)).not.toBeInTheDocument()
    expect(within(pane).getByRole('link', { name: '下载' })).toHaveAttribute('href', '/api/files/f1?download=true&version=3')
    expect(sheetUrls.at(-1)).toBe('/api/files/f1/sheets?version=3')
    expect(sheetUrls).not.toContain('/api/files/f1/sheets?version=1')
  })

  it('an old version from the history says so; clicking the quote again goes back to the latest', async () => {
    const quote: FileQuote = { attachment: { ...book, version: 3 }, messageId: 'm1', senderId: 'u2', sentAt: '2026-12-28T08:00:00Z', version: 1, sheet: '明细', cell: 'B2', text: '8' }
    open([message('m2', 2, { body: '看这里', fileQuote: quote })], { status: 200, body: WORKBOOK }, () => versions(3))
    const card = await screen.findByRole('button', { name: /明细 · B2：8/ })
    fireEvent.click(card)
    const pane = await screen.findByRole('region', { name: /补货\.xlsx/ })
    await within(pane).findByRole('button', { name: '编辑' })
    fireEvent.click(within(pane).getByRole('button', { name: '更多' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '版本历史' }))
    const history = await screen.findByRole('dialog', { name: '版本历史' })
    fireEvent.click(within(history).getAllByRole('button', { name: '查看' }).at(-1)!)
    expect(await within(pane).findByText(/正在看第 1 版/)).toBeInTheDocument()
    expect(within(pane).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
    fireEvent.click(card)
    expect(await within(pane).findByRole('button', { name: '编辑' })).toBeInTheDocument()
    expect(within(pane).queryByText(/正在看第/)).not.toBeInTheDocument()
  })

  it('edits in a frame on the editor site, only trusts messages from it, then shows the saved version', async () => {
    let latest = 1
    open([message('m1', 1, { attachments: [book] })], { status: 200, body: WORKBOOK }, () => versions(latest))
    fireEvent.click(await screen.findByRole('button', { name: '打开 补货.xlsx' }))
    const pane = await screen.findByRole('region', { name: /补货\.xlsx/ })
    fireEvent.click(await within(pane).findByRole('button', { name: '编辑' }))
    const frame = await waitFor(() => {
      const found = pane.querySelector('iframe')
      expect(found).not.toBeNull()
      return found!
    })
    expect(frame.src).toMatch(/^https:\/\/office\.k\.example\//)
    const post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
    const say = (type: string, value?: unknown, origin = 'https://office.k.example') =>
      act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type, value }, origin, source: frame.contentWindow })))
    say('office:ready', undefined, 'https://evil.example')
    expect(post).not.toHaveBeenCalled()
    say('office:ready')
    expect(post).toHaveBeenCalledWith({ type: 'office:open', config: { token: 'signed' }, print: 'pages' }, 'https://office.k.example')
    say('office:opened')
    say('office:dirty', true)
    say('office:dirty', false)
    fireEvent.click(within(pane).getByRole('button', { name: '完成' }))
    await waitFor(() => expect(post).toHaveBeenLastCalledWith({ type: 'office:finish' }, 'https://office.k.example'))
    latest = 2
    say('office:finishing')
    expect(await within(pane).findByText('已存成第 2 版', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(pane.querySelector('iframe')).toBeNull()
  })

  it('has no edit button when the server says no', async () => {
    open([message('m1', 1, { attachments: [book] })], { status: 200, body: WORKBOOK }, () => versions(2, false))
    fireEvent.click(await screen.findByRole('button', { name: '打开 补货.xlsx' }))
    const pane = await screen.findByRole('region', { name: /补货\.xlsx/ })
    expect(await within(pane).findByText(/第 2 版/)).toBeInTheDocument()
    expect(within(pane).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
  })

  it('says why a file does not open and still offers the original', async () => {
    open([message('m1', 1, { attachments: [book, attachment('f2', '大.pdf', 'application/pdf', 60 * 1024 * 1024)] })], { status: 422, body: { code: 'preview_failed' } })
    fireEvent.click(await screen.findByRole('button', { name: '打开 补货.xlsx' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('可能加了密码')
    expect(screen.getByRole('link', { name: '下载原文件' })).toHaveAttribute('href', '/api/files/f1?download=true&version=1')
    fireEvent.click(screen.getByRole('button', { name: '打开 大.pdf' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('50 MB')
  })
})
