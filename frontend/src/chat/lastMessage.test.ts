import { describe, expect, it } from 'vitest'
import type { Conversation, Message } from '../api/types'
import { previewOf, withChangedMessage, withNewMessage } from './lastMessage'

const message = (over: Partial<Message> = {}): Message => ({
  id: 'm1',
  conversationId: 'c1',
  seq: 5,
  updatedSeq: 5,
  senderId: 'u1',
  clientMsgId: 'x',
  body: '你好',
  replyToId: null,
  replyTo: null,
  mentionIds: [],
  mentionsAll: false,
  reactions: [],
  attachments: [],
  editedAt: null,
  deletedAt: null,
  createdAt: '2026-12-09T10:00:00Z',
  ...over,
})

describe('会话列表的预览', () => {
  it('和服务器一样：空白压成一个空格，太长只留开头，文件、贴纸、撤回各算一种', () => {
    expect(previewOf(message({ body: '  第一行\n\n  第二行 ' }))).toEqual({ seq: 5, senderId: 'u1', kind: 'text', text: '第一行 第二行' })
    expect(previewOf(message({ body: '字'.repeat(100) })).text).toBe('字'.repeat(80) + '…')
    const file = { id: 'a', fileName: '报价.pdf' } as Message['attachments'][number]
    expect(previewOf(message({ body: '', attachments: [file] }))).toMatchObject({ kind: 'file', text: '报价.pdf' })
    expect(previewOf(message({ deletedAt: '2026-12-09T10:01:00Z' }))).toMatchObject({ kind: 'deleted', text: '' })
  })

  it('新消息只往前走；改了的消息只有正好是预览那条才换', () => {
    const c = { lastMessage: { seq: 7, senderId: 'u2', kind: 'text', text: '新的' } } as Conversation
    expect(withNewMessage(c, message({ seq: 6 }))).toBe(c)
    expect(withNewMessage(c, message({ seq: 8, body: '更新的' })).lastMessage?.text).toBe('更新的')
    expect(withChangedMessage(c, message({ seq: 6, deletedAt: 'x' }))).toBe(c)
    expect(withChangedMessage(c, message({ seq: 7, deletedAt: 'x' })).lastMessage?.kind).toBe('deleted')
  })

  it('时间跟着预览一起换：晚到的旧消息不把时间拨回去', () => {
    const c = {
      lastMessage: { seq: 12, senderId: 'u2', kind: 'text', text: '新的' }, lastMessageAt: '2026-12-09T12:00:00Z',
    } as Conversation
    expect(withNewMessage(c, message({ seq: 11, createdAt: '2026-12-09T11:00:00Z' })).lastMessageAt).toBe('2026-12-09T12:00:00Z')
    expect(withNewMessage(c, message({ seq: 13, createdAt: '2026-12-09T13:00:00Z' })).lastMessageAt).toBe('2026-12-09T13:00:00Z')
  })

  it('私聊有新消息：拖过的「最近」位置清掉，跳到最上面；频道的位置不动', () => {
    const chat = { teamId: null, recentPosition: 3, lastMessage: null } as Conversation
    expect(withNewMessage(chat, message()).recentPosition).toBeNull()
    const channel = { teamId: 't1', recentPosition: 3, lastMessage: null } as Conversation
    expect(withNewMessage(channel, message()).recentPosition).toBe(3)
  })
})
