import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DriveFolder, DriveItem } from '../api/drive'
import type { Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { chatFilePath } from './apart'

// 文件开在自己的标签页（ADR-0043）：电脑上点表格、文档是链接，手机上还是整屏打开；单独的页面里没有外框

const now = '2026-12-30T08:00:00Z'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const item = (id: string, name: string, mimeType: string): DriveItem => ({
  id, name, mimeType, folder: false, parentId: null, size: 2048, image: mimeType.startsWith('image/'), thumbnail: false, childCount: 0, ownerId: 'u1',
  createdBy: 'u1', createdAt: now, updatedAt: now, shares: [], preview: true, version: 1, comments: 0, starred: false,
})
const book = item('f1', '管理费.xlsx', XLSX)
const photo = item('f2', '门店.png', 'image/png')
const root: DriveFolder = { id: null, name: null, ownerId: 'u1', role: 'owner', path: [], shares: [], sharedAbove: false, items: [book, photo] }

const message = {
  id: 'm3', conversationId: 'g1', seq: 3, updatedSeq: 3, senderId: 'u1', clientMsgId: 'm3', body: '', replyToId: null, replyTo: null, mentionIds: [],
  mentionsAll: false, reactions: [], editedAt: null, deletedAt: null, createdAt: now,
  attachments: [{ id: 'a1', fileName: '补货.xlsx', mimeType: XLSX, size: 2048, image: false, thumbnail: false }],
} as unknown as Message

const urls: string[] = []
const handler = (url: string) => {
  urls.push(url)
  const path = new URL(url, 'http://x').pathname
  if (url === '/api/me') return { status: 200, body: { id: 'u1', email: 'a@k.example', displayName: 'Ana', companyName: 'K', role: 'employee', locale: 'zh-CN', theme: 'system', policyAccepted: true, avatarUrl: null } }
  if (url === '/api/auth/csrf') return { status: 204 }
  if (url === '/api/teams' || url === '/api/chats') return { status: 200, body: [] }
  if (url === '/api/presence/status') return { status: 200, body: {} }
  if (path === '/api/drive/usage') return { status: 200, body: { used: 1, trash: 0, quota: 100 } }
  if (path === '/api/drive/items') return { status: 200, body: root }
  if (path === '/api/drive/items/f2') return { status: 200, body: { item: photo, place: { kind: 'mine', path: [] }, openedAt: null } }
  if (path === '/api/conversations/g1') return { status: 200, body: { id: 'g1', teamId: null, type: 'group', name: '门店' } }
  if (path === '/api/conversations/g1/messages') return { status: 200, body: { messages: [message], hasMore: true, syncSeq: null } }
  if (path === '/api/files/a1/sheets') return { status: 200, body: { styles: [], sheets: [{ name: '明细', cols: [], rows: [{ r: 1, c: [[0, '鲜奶', -1]] }], merges: [], hiddenRows: [], cut: false }] } }
  return { status: 404, body: { code: 'unknown' } }
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  urls.length = 0
  stubViewport(false, { mouse: true })
  HTMLDialogElement.prototype.show = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.showModal = HTMLDialogElement.prototype.show
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('files in their own tab', () => {
  it('with a mouse a spreadsheet is a link to a new tab; a picture still opens here', async () => {
    renderAt('/files/drive', handler)
    const table = await screen.findByRole('table')
    const link = within(table).getAllByRole('link', { name: /管理费/ })[0]
    expect(link).toHaveAttribute('href', '/open/file/f1')
    expect(link).toHaveAttribute('target', '_blank')
    expect(within(table).queryByRole('link', { name: /门店/ })).not.toBeInTheDocument()
    expect(within(table).getAllByRole('button', { name: /门店/ }).length).toBeGreaterThan(0)
  })

  it('without a mouse everything opens on this page', async () => {
    stubViewport(false)
    renderAt('/files/drive', handler)
    const table = await screen.findByRole('table')
    expect(within(table).queryByRole('link', { name: /管理费/ })).not.toBeInTheDocument()
  })

  it('the page for one file has its name on the tab and none of the app around it; close leaves', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined)
    renderAt('/open/file/f2', handler)
    await waitFor(() => expect(document.title).toBe('门店.png'))
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '关闭' }))
    await waitFor(() => expect(close).toHaveBeenCalled())
  })

  it('a file from a chat is found by the number of its message; a recalled one only says so', async () => {
    const path = chatFilePath('g1', { file: message.attachments[0], source: { messageId: 'm3', seq: 3, senderId: 'u1', sentAt: now }, place: { sheet: '明细', cell: 'A1' } })
    expect(path).toBe(`/open/chat/g1/3/a1?${new URLSearchParams({ sheet: '明细', cell: 'A1' })}`)
    renderAt(path, handler)
    expect(await screen.findByRole('group', { name: /工作表 明细/ })).toBeInTheDocument()
    expect(urls).toContain('/api/conversations/g1/messages?before=4&limit=1')
    expect(document.title).toBe('补货.xlsx')
    expect(screen.queryByRole('link', { name: '在新标签页打开' })).not.toBeInTheDocument()
  })

  it('says so when the file is gone', async () => {
    renderAt('/open/chat/g1/3/other', handler)
    expect(await screen.findByRole('heading', { name: '文件不在了' })).toBeInTheDocument()
  })
})
