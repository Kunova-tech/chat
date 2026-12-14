import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dropAllPreviews, holdPreviews, KEEP_AFTER_SENT_MS, localPreview } from './localPreviews'
import { useMessageStore, type PendingMessage } from './messageStore'

// 自己刚发的图片、视频的本机预览：「发送中」的时候一直留着（断网等很久也不坏），
// 服务器收到（或者删掉这条）以后再过一会儿才释放，正式的消息先拿它垫着

const pending = (clientMsgId: string): PendingMessage => ({
  clientMsgId, conversationId: 'c1', body: '', replyToId: null, mentionIds: [], mentionsAll: false, attachments: [],
  createdAt: '2026-12-13T08:00:00Z', status: 'sending',
})

describe('local previews of a message just sent', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useMessageStore.getState().reset()
    dropAllPreviews()
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stay while the message is sending, however long, and go a while after the server has it', () => {
    useMessageStore.getState().addPending(pending('x1'))
    holdPreviews('c1', 'x1', [['a1', { key: 'k1', url: 'blob:a1' }]])
    expect(localPreview('a1')).toEqual({ key: 'k1', url: 'blob:a1' })

    vi.advanceTimersByTime(10 * 60_000)
    expect(localPreview('a1')).toBeDefined()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()

    useMessageStore.getState().confirm('c1', ['x1'])
    vi.advanceTimersByTime(KEEP_AFTER_SENT_MS - 1)
    expect(localPreview('a1')).toBeDefined()
    vi.advanceTimersByTime(1)
    expect(localPreview('a1')).toBeUndefined()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a1')
  })

  it('go when the failed message is deleted', () => {
    useMessageStore.getState().addPending(pending('x1'))
    holdPreviews('c1', 'x1', [['a1', { key: 'k1', url: 'blob:a1' }]])
    useMessageStore.getState().removePending('c1', 'x1')
    vi.advanceTimersByTime(KEEP_AFTER_SENT_MS)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a1')
  })

  it('all go at once when signing out', () => {
    useMessageStore.getState().addPending(pending('x1'))
    holdPreviews('c1', 'x1', [['a1', { key: 'k1', url: 'blob:a1' }], ['a2', { key: 'k2', url: 'blob:a2' }]])
    dropAllPreviews()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a1')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a2')
    expect(localPreview('a1')).toBeUndefined()
  })
})
