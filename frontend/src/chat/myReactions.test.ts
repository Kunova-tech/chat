import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'
import { ApiError } from '../api/client'
import { shownMessage, useMyReactions, withMine } from './myReactions'
import { toggleReaction } from './sync'

const add = vi.hoisted(() => vi.fn())
const remove = vi.hoisted(() => vi.fn())
vi.mock('../api/conversations', async (original) => ({ ...(await original<object>()), addReaction: add, removeReaction: remove }))

const message = (reactions: Message['reactions'] = []) => ({ id: 'm1', conversationId: 'c1', clientMsgId: 'x', reactions }) as unknown as Message
const seen = (m: Message) => shownMessage(m, 'me').reactions.map((r) => `${r.emoji}${r.userIds.join()}`)
const settled = () => new Promise((r) => setTimeout(r))

describe('my reaction shows at once', () => {
  beforeEach(() => {
    add.mockReset()
    remove.mockReset()
    useMyReactions.setState({ byMessage: {} })
  })

  it('one reaction each: a new one replaces mine, others stay', () => {
    const before = [{ emoji: '👍', userIds: ['a', 'me'] }, { emoji: '😂', userIds: ['me'] }]
    expect(withMine(before, '❤️', 'me')).toEqual([{ emoji: '👍', userIds: ['a'] }, { emoji: '❤️', userIds: ['me'] }])
    expect(withMine([{ emoji: '👍', userIds: ['a'] }], '👍', 'me')).toEqual([{ emoji: '👍', userIds: ['a', 'me'] }])
    expect(withMine([{ emoji: '👍', userIds: ['me'] }], null, 'me')).toEqual([])
    const same = [{ emoji: '👍', userIds: ['me', 'a'] }]
    expect(withMine(same, '👍', 'me')).toBe(same)
  })

  it('is there before the server answers; tapping again takes it off, in order', async () => {
    let answer = (_: Message) => {}
    add.mockReturnValue(new Promise<Message>((resolve) => (answer = resolve)))
    remove.mockResolvedValue(message())
    const first = toggleReaction(message(), '👍', 'me')
    expect(seen(message())).toEqual(['👍me'])
    const second = toggleReaction(message(), '👍', 'me')
    expect(seen(message())).toEqual([])
    await settled()
    expect(add).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()
    answer(message([{ emoji: '👍', userIds: ['me'] }]))
    await Promise.all([first, second])
    expect(remove).toHaveBeenCalledWith('m1', '👍')
    expect(useMyReactions.getState().byMessage).toEqual({})
  })

  it('goes back when the server refuses', async () => {
    add.mockRejectedValue(new ApiError(500, 'x'))
    const tried = toggleReaction(message(), '👍', 'me')
    expect(seen(message())).toEqual(['👍me'])
    await expect(tried).rejects.toBeInstanceOf(ApiError)
    expect(seen(message())).toEqual([])
  })
})
