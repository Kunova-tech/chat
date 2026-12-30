import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Attachment, Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { MessageItem } from './MessageItem'
import type { MemberMap } from './names'
import { stampPlace } from './stampPlace'

const members = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null, department: { id: 'd1', nameZh: '技术部', nameEn: 'Technology' } }],
]) as unknown as MemberMap

const message = {
  id: 'm1', conversationId: 'c1', seq: 1, updatedSeq: 1, senderId: 'u2', clientMsgId: 'x', body: '更了', replyToId: null, replyTo: null,
  mentionIds: [], mentionsAll: false, reactions: [], attachments: [], editedAt: null, deletedAt: null, createdAt: '2026-12-22T02:54:00Z',
} as unknown as Message

function show(phone: boolean, conversationType: Conversation['type'], over: Partial<Message> = {}) {
  stubViewport(phone)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(meKey, { id: 'u1', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' })
  return render(
    <QueryClientProvider client={client}>
      <MessageItem message={{ ...message, ...over }} grouped={false} members={members} active={false} onActivate={() => {}} conversationType={conversationType} />
    </QueryClientProvider>,
  ).container
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('message time', () => {
  it('phone group: only the name above, the time is inside the bubble', () => {
    const el = show(true, 'group')
    expect(el.querySelector('.msg-meta')).toHaveTextContent(/^王芳$/)
    expect(el.querySelectorAll('time')).toHaveLength(1)
    expect(el.querySelector('.msg-body time')).toHaveClass('msg-stamp', 'is-in')
  })

  it('phone direct chat: no name line, screen readers still hear who sent it', () => {
    const el = show(true, 'dm')
    expect(el.querySelector('.msg-meta')).toBeNull()
    expect(el.querySelector('.msg-body .visually-hidden')).toHaveTextContent('王芳')
    expect(el.querySelector('.msg-body time')).not.toBeNull()
  })

  it('desktop keeps name, department and time in one line', () => {
    const el = show(false, 'dm')
    expect(el.querySelector('.msg-meta')).toHaveTextContent(/王芳.*技术部.*:/)
    expect(el.querySelector('.msg-stamp')).toBeNull()
  })
})

describe('words sent with a picture', () => {
  const file = (over: Partial<Attachment>) => ({ id: 'a1', fileName: 'a.png', mimeType: 'image/png', size: 1, image: true, thumbnail: false, width: 800, height: 600, ...over }) as Attachment
  /** 气泡里字和附件谁在上面 */
  const wordsBelow = (el: HTMLElement, words: string) => {
    const texts = document.createTreeWalker(el.querySelector('.msg-body')!, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) if (texts.currentNode.textContent === words) break
    return !!(el.querySelector('.attachments')!.compareDocumentPosition(texts.currentNode) & Node.DOCUMENT_POSITION_FOLLOWING)
  }

  it('are a caption under it (like WhatsApp), on a phone with the time after them', () => {
    expect(wordsBelow(show(false, 'dm', { attachments: [file({})] }), '更了')).toBe(true)
    const phone = show(true, 'dm', { attachments: [file({}), file({ id: 'v', image: false, mimeType: 'video/mp4' })] })
    expect(wordsBelow(phone, '更了')).toBe(true)
    expect(phone.querySelectorAll('time')).toHaveLength(1)
    expect(phone.querySelector('.msg-caption time')).toHaveClass('is-in')
  })

  it('stay above when they were put before it in the box, and above plain files', () => {
    expect(wordsBelow(show(false, 'dm', { body: '更了\ufffc', attachments: [file({})] }), '更了')).toBe(false)
    expect(wordsBelow(show(false, 'dm', { attachments: [file({ image: false, mimeType: 'application/pdf', fileName: 'a.pdf' })] }), '更了')).toBe(false)
  })
})

describe('stampPlace', () => {
  const file = (over: Partial<Attachment>) => ({ image: true, width: 800, height: 600, ...over }) as Attachment

  it('sits on photos, below files, stickers and very narrow pictures', () => {
    expect(stampPlace(false, false, [file({})])).toBe('in')
    expect(stampPlace(true, false, [file({})])).toBe('over')
    expect(stampPlace(true, false, [file({}), file({})])).toBe('over')
    expect(stampPlace(true, false, [file({ width: 200, height: 1600 })])).toBe('under')
    expect(stampPlace(true, false, [file({ image: false, fileName: 'a.pdf' })])).toBe('under')
    expect(stampPlace(true, true, [])).toBe('under')
  })
})
