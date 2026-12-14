import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { catchUpNotices, noteNotice, resetMissedNoticesForTests, type MissedNotice } from './missedNotices'

const notice = (noticeId: number, conversationId: string | null, body: string): MissedNotice =>
  ({ noticeId, conversationId, body, title: 'Ann', url: '/chat/c/x', tag: `tag-${conversationId ?? body}`, mention: false }) as MissedNotice

let responses: { latest: number; items: MissedNotice[] }[] = []
const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(responses.shift() ?? { latest: 0, items: [] })))

describe('desktop catches up on notifications missed while offline', () => {
  beforeEach(() => {
    resetMissedNoticesForTests()
    responses = []
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('the first connection only takes the starting point and shows nothing', async () => {
    const show = vi.fn()
    responses.push({ latest: 100, items: [] })
    await catchUpNotices(show)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/notifications/recent')
    expect(show).not.toHaveBeenCalled()
  })

  it('after a reconnect it shows what came after the last one, the newest per chat', async () => {
    const show = vi.fn()
    responses.push({ latest: 100, items: [] })
    await catchUpNotices(show)
    responses.push({
      latest: 105,
      items: [notice(101, 'a', 'first in a'), notice(102, 'b', 'in b'), notice(103, 'a', 'second in a'), notice(104, null, 'meeting')],
    })
    await catchUpNotices(show)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/notifications/recent?after=100')
    expect(show.mock.calls.map(([id, n]) => [id, n.body])).toEqual([
      ['a', 'second in a'],
      ['b', 'in b'],
      [null, 'meeting'],
    ])
    // 下次从最大的号接着
    responses.push({ latest: 105, items: [] })
    await catchUpNotices(show)
    expect(fetchMock.mock.calls[2][0]).toBe('/api/notifications/recent?after=105')
  })

  it('notifications that already came over the WebSocket are not shown again', async () => {
    const show = vi.fn()
    responses.push({ latest: 100, items: [] })
    await catchUpNotices(show)
    noteNotice(102)
    responses.push({ latest: 103, items: [notice(103, 'a', 'new')] })
    await catchUpNotices(show)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/notifications/recent?after=102')
    expect(show).toHaveBeenCalledTimes(1)
  })

  it('a failed request shows nothing and tries again next time', async () => {
    const show = vi.fn()
    fetchMock.mockImplementationOnce(async () => {
      throw new Error('offline')
    })
    await catchUpNotices(show)
    responses.push({ latest: 7, items: [] })
    await catchUpNotices(show)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/notifications/recent')
    expect(show).not.toHaveBeenCalled()
  })
})
