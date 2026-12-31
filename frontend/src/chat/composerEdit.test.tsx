import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { ApiError } from '../api/client'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { Composer } from './Composer'
import { startEdit, useEditDraft } from './editDraft'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { edit, send } from './sync'
import { textDrafts } from './textDrafts'

vi.mock('./sync', () => ({
  send: vi.fn(),
  edit: vi.fn(async () => {}),
}))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])

const conversation = {
  id: 'c1',
  teamId: null,
  type: 'dm',
  memberIds: ['u1', 'u2'],
  postPolicy: 'everyone',
} as unknown as Conversation

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c1',
    seq: 1,
    updatedSeq: 1,
    senderId: 'u1',
    clientMsgId: 'x1',
    body: 'oi?',
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-08T12:22:00Z',
    systemEvent: null,
    ...patch,
  }) as Message

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" autoFocus={false} />
    </QueryClientProvider>,
  )
}

const input = () => screen.getByRole('combobox', { name: '发消息给 王芳' }) as HTMLTextAreaElement

describe('the length limit', () => {
  it('takes 20000 characters, one more turns sending off and shows the count', async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    textDrafts.set('c1', '')
    setup()
    fireEvent.change(input(), { target: { value: '长'.repeat(20_000) } })
    expect(screen.getByText('20000 / 20000 字')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
    fireEvent.change(input(), { target: { value: '长'.repeat(20_001) } })
    expect(screen.getByText('20001 / 20000 字')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    textDrafts.set('c1', '')
    vi.unstubAllGlobals()
  })
})

describe('editing a message in the composer', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    useEditDraft.setState({ byConversation: {} })
    useReplyDraft.setState({ byConversation: {} })
    textDrafts.set('c1', '')
  })
  afterEach(() => vi.unstubAllGlobals())

  it('puts the message in the box with an 编辑消息 bar; Enter saves and the unsent draft comes back', async () => {
    setup()
    fireEvent.change(input(), { target: { value: '还没发的草稿' } })
    const m = message()
    act(() => startEdit(m))
    expect(screen.getByText('编辑消息')).toBeInTheDocument()
    expect(input().value).toBe('oi?')
    // 编辑时不能加附件、贴纸；右边是「保存」
    expect(screen.queryByRole('button', { name: '添加文件' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument()
    expect(screen.getByText('Enter 保存，Esc 取消')).toBeInTheDocument()

    fireEvent.change(input(), { target: { value: 'oi? ? ?' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(edit).toHaveBeenCalledWith(m, { body: 'oi? ? ?', mentionIds: [], mentionsAll: false }))
    expect(send).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('编辑消息')).not.toBeInTheDocument())
    expect(input().value).toBe('还没发的草稿')
    expect(useEditDraft.getState().byConversation.c1).toBeUndefined()
  })

  it('Esc or × cancels without saving', () => {
    setup()
    act(() => startEdit(message()))
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(screen.queryByText('编辑消息')).not.toBeInTheDocument()
    expect(input().value).toBe('')

    act(() => startEdit(message()))
    fireEvent.click(screen.getByRole('button', { name: '取消编辑' }))
    expect(screen.queryByText('编辑消息')).not.toBeInTheDocument()
    expect(edit).not.toHaveBeenCalled()
  })

  it('keeps the people it @-mentioned while their names are still in the text', async () => {
    setup()
    const m = message({ body: '@王芳 看一下', mentionIds: ['u2'] })
    act(() => startEdit(m))
    fireEvent.change(input(), { target: { value: '@王芳 看一下，周五前' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(edit).toHaveBeenCalledWith(m, { body: '@王芳 看一下，周五前', mentionIds: ['u2'], mentionsAll: false }))
  })

  it('a failed save stays in edit mode and says why', async () => {
    vi.mocked(edit).mockRejectedValueOnce(new ApiError(409, 'edit_expired'))
    setup()
    act(() => startEdit(message()))
    fireEvent.change(input(), { target: { value: '改了' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('编辑消息')).toBeInTheDocument()
    expect(input().value).toBe('改了')
  })

  it('saving without changes just closes edit mode', () => {
    setup()
    act(() => startEdit(message()))
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(edit).not.toHaveBeenCalled()
    expect(screen.queryByText('编辑消息')).not.toBeInTheDocument()
  })
})

describe('composer focus when a conversation opens', () => {
  const open = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(meKey, me)
    render(
      <QueryClientProvider client={client}>
        <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" />
      </QueryClientProvider>,
    )
  }
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    textDrafts.set('c1', '')
  })
  afterEach(() => vi.unstubAllGlobals())

  it('computer: the box is focused right away', () => {
    stubViewport(false)
    open()
    expect(input()).toHaveFocus()
  })

  it('phone: not focused, so the keyboard does not pop up over the messages', () => {
    stubViewport(true)
    open()
    expect(input()).not.toHaveFocus()
  })
})

describe('the Enter key', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.clearAllMocks()
    useEditDraft.setState({ byConversation: {} })
    useReplyDraft.setState({ byConversation: {} })
    textDrafts.set('c1', '')
  })
  afterEach(() => vi.unstubAllGlobals())

  it('computer: Enter sends', () => {
    stubViewport(false)
    setup()
    expect(input()).toHaveAttribute('enterkeyhint', 'send')
    fireEvent.change(input(), { target: { value: '你好' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({ body: '你好' }))
  })

  it('phone: Enter is a new line, only the 发送 button sends', () => {
    stubViewport(true)
    setup()
    expect(input()).toHaveAttribute('enterkeyhint', 'enter')
    fireEvent.change(input(), { target: { value: '第一行' } })
    const notPrevented = fireEvent.keyDown(input(), { key: 'Enter' })
    // 没拦下按键，浏览器照常在框里换行
    expect(notPrevented).toBe(true)
    expect(send).not.toHaveBeenCalled()
    fireEvent.change(input(), { target: { value: '第一行\n第二行' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(send).toHaveBeenCalledWith('c1', expect.objectContaining({ body: '第一行\n第二行' }))
  })
})
