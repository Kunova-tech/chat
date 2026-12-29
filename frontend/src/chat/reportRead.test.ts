import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { markRead } from '../api/conversations'
import { forgetReads, reportRead, retryReads } from './reportRead'

vi.mock('../api/conversations', () => ({ markRead: vi.fn() }))

const post = vi.mocked(markRead)
const offline = () => Promise.reject(new ApiError(0, 'network'))
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('reportRead', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    post.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    forgetReads()
    vi.useRealTimers()
  })

  it('reports once when it goes through', async () => {
    reportRead('c1', 5)
    await wait(300_000)
    retryReads()
    await wait(0)
    expect(post.mock.calls).toEqual([['c1', 5, false, false]])
  })

  it('tries again later when the network fails, and stops once it goes through', async () => {
    post.mockImplementationOnce(offline).mockImplementationOnce(() => Promise.reject(new ApiError(503, 'unavailable')))
    reportRead('c1', 5)
    await wait(1_900)
    expect(post).toHaveBeenCalledTimes(1)
    await wait(200)
    expect(post).toHaveBeenCalledTimes(2)
    await wait(5_000)
    expect(post).toHaveBeenCalledTimes(3)
    await wait(300_000)
    expect(post).toHaveBeenCalledTimes(3)
  })

  it('gives up after a few tries until the connection is back', async () => {
    post.mockImplementation(offline)
    reportRead('c1', 5)
    await wait(3_600_000)
    expect(post).toHaveBeenCalledTimes(6)
    expect(await retryReads()).toBe(false)
    expect(post).toHaveBeenCalledTimes(7)
    post.mockResolvedValue(undefined)
    // 有报上的：重新连上时会话列表要跟着再拉一次
    expect(await retryReads()).toBe(true)
    expect(post).toHaveBeenCalledTimes(8)
    expect(await retryReads()).toBe(false)
    await wait(300_000)
    expect(post).toHaveBeenCalledTimes(8)
  })

  it('stays hidden when it only gets through later', async () => {
    post.mockImplementationOnce(offline)
    reportRead('c1', 5, true)
    await wait(3_000)
    expect(post.mock.calls).toEqual([['c1', 5, false, true], ['c1', 5, true, true]])
  })

  it('does not insist when the server refuses', async () => {
    post.mockImplementation(() => Promise.reject(new ApiError(404, 'not_found')))
    reportRead('c1', 5)
    await wait(300_000)
    retryReads()
    await wait(0)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('only reports the furthest place, one conversation does not hold up another', async () => {
    post.mockImplementationOnce(offline).mockImplementationOnce(offline)
    reportRead('c1', 5)
    reportRead('c2', 9)
    await wait(1_000)
    reportRead('c1', 7)
    await wait(300_000)
    // 补报的说明是补报的（这期间在别的设备上标了未读，服务器不会又变成已读）；刚看到的不是
    expect(post.mock.calls).toEqual([
      ['c1', 5, false, false],
      ['c2', 9, false, false],
      ['c1', 7, false, false],
      ['c2', 9, true, false],
    ])
  })

  it('does not go back to an older place while the newer one is still waiting', async () => {
    post.mockImplementationOnce(offline)
    reportRead('c1', 7)
    await wait(0)
    reportRead('c1', 5)
    await wait(0)
    expect(post.mock.calls).toEqual([
      ['c1', 7, false, false],
      ['c1', 7, false, false],
    ])
  })

  it('drops what is waiting once marked unread, even when the answer comes later', async () => {
    let fail = () => {}
    post
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = () => reject(new ApiError(0, 'network')))))
      .mockImplementationOnce(offline)
    reportRead('c1', 5)
    reportRead('c2', 5)
    await wait(0)
    forgetReads('c1')
    fail()
    await wait(300_000)
    retryReads()
    await wait(0)
    expect(post.mock.calls).toEqual([
      ['c1', 5, false, false],
      ['c2', 5, false, false],
      ['c2', 5, true, false],
    ])
  })

  it('drops everything when signing out', async () => {
    post.mockImplementation(offline)
    reportRead('c1', 5)
    reportRead('c2', 5)
    await wait(0)
    forgetReads()
    await wait(300_000)
    retryReads()
    await wait(0)
    expect(post).toHaveBeenCalledTimes(2)
  })
})
