import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { Composer } from './Composer'
import { useEditDraft } from './editDraft'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { textDrafts } from './textDrafts'

vi.mock('./sync', () => ({ send: vi.fn(), edit: vi.fn(async () => {}) }))

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm1', conversationId: 'c1', seq: 1, updatedSeq: 1, senderId: 'u1', clientMsgId: 'x1', body: '明天开会',
    replyToId: null, replyTo: null, mentionIds: [], mentionsAll: false, reactions: [], attachments: [],
    editedAt: null, deletedAt: null, createdAt: '2026-12-08T12:22:00Z', systemEvent: null, ...patch,
  }) as Message

// 模块一加载就从本机读编辑草稿：每次重新加载一遍，模拟刷新页面
const reload = async () => {
  vi.resetModules()
  return import('./editDraft')
}

describe('edit drafts across a reload', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('still edits the same message, with the half-changed text', async () => {
    const before = await reload()
    before.keepEditDraftsFor('u1')
    before.useEditDraft.getState().set('c1', message())
    before.useEditDraft.getState().setText('c1', '明天下午开会')

    const after = await reload()
    after.keepEditDraftsFor('u1')
    expect(after.useEditDraft.getState().byConversation.c1?.id).toBe('m1')
    expect(after.useEditDraft.getState().texts.c1).toBe('明天下午开会')
  })

  it('a saved or cancelled edit does not come back', async () => {
    const before = await reload()
    before.keepEditDraftsFor('u1')
    before.startEdit(message())
    before.useEditDraft.getState().setText('c1', '改了')
    before.stopEdit('c1')
    const after = await reload()
    expect(after.useEditDraft.getState().byConversation.c1).toBeUndefined()
    expect(after.useEditDraft.getState().texts.c1).toBeUndefined()
  })

  it('someone else signing in, or signing out, clears them', async () => {
    const before = await reload()
    before.keepEditDraftsFor('u1')
    before.useEditDraft.getState().set('c1', message())

    const other = await reload()
    other.keepEditDraftsFor('u2')
    expect(other.useEditDraft.getState().byConversation).toEqual({})

    other.useEditDraft.getState().set('c1', message())
    other.forgetEditDrafts()
    expect((await reload()).useEditDraft.getState().byConversation).toEqual({})
  })
})

describe('the composer while editing', () => {
  const members: MemberMap = new Map([
    ['u1', { displayName: 'Ana', avatarUrl: null }],
    ['u2', { displayName: '王芳', avatarUrl: null }],
  ])
  const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

  function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(meKey, { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' })
    return render(
      <QueryClientProvider client={client}>
        <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" autoFocus={false} />
      </QueryClientProvider>,
    )
  }
  const input = () => screen.getByRole('combobox', { name: '发消息给 王芳' }) as HTMLTextAreaElement

  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    useMessageStore.getState().reset()
    textDrafts.set('c1', '还没发的草稿')
    useEditDraft.setState({ byConversation: {}, texts: {} })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('comes back editing, with the changed text, and the unsent draft returns on Esc', () => {
    // 刷新前：在编辑 m1，框里改成了「明天下午开会」
    useEditDraft.setState({ byConversation: { c1: message() }, texts: { c1: '明天下午开会' } })
    setup()
    expect(screen.getByText('编辑消息')).toBeInTheDocument()
    expect(input().value).toBe('明天下午开会')

    fireEvent.change(input(), { target: { value: '明天下午三点开会' } })
    expect(useEditDraft.getState().texts.c1).toBe('明天下午三点开会')
    // 编辑时打的字不算普通草稿
    expect(textDrafts.get('c1')).toBe('还没发的草稿')

    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(screen.queryByText('编辑消息')).not.toBeInTheDocument()
    expect(input().value).toBe('还没发的草稿')
  })

  it('stops editing when that message is deleted', () => {
    useMessageStore.getState().merge('c1', [message()])
    useEditDraft.setState({ byConversation: { c1: message() }, texts: {} })
    setup()
    expect(screen.getByText('编辑消息')).toBeInTheDocument()
    act(() => useMessageStore.getState().merge('c1', [message({ updatedSeq: 3, deletedAt: '2026-12-08T12:40:00Z' })]))
    expect(screen.queryByText('编辑消息')).not.toBeInTheDocument()
    expect(useEditDraft.getState().byConversation.c1).toBeUndefined()
    expect(input().value).toBe('还没发的草稿')
  })
})
