import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 模块一加载就从本机读草稿，所以每个测试重新加载一次，模拟刷新页面
const reload = async () => {
  vi.resetModules()
  return import('./textDrafts')
}

describe('textDrafts', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('keeps what was typed after the page reloads', async () => {
    const first = await reload()
    first.keepTextDraftsFor('u1')
    first.textDrafts.set('c1', '还没发的话')
    first.textDrafts.set('c2', '   ')

    const after = await reload()
    expect(after.textDrafts.get('c1')).toBe('还没发的话')
    // 只有空格的不算草稿，不存
    expect(after.textDrafts.has('c2')).toBe(false)
    after.keepTextDraftsFor('u1')
    expect(after.textDrafts.get('c1')).toBe('还没发的话')
  })

  it('a sent message clears the draft for good', async () => {
    const first = await reload()
    first.textDrafts.set('c1', '草稿')
    first.textDrafts.set('c1', '')
    expect((await reload()).textDrafts.has('c1')).toBe(false)
  })

  it('someone else signing in on this device does not see the drafts', async () => {
    const first = await reload()
    first.keepTextDraftsFor('u1')
    first.textDrafts.set('c1', '我的草稿')

    const after = await reload()
    after.keepTextDraftsFor('u2')
    expect(after.textDrafts.size).toBe(0)
    expect((await reload()).textDrafts.size).toBe(0)
  })

  it('signing out clears them', async () => {
    const first = await reload()
    first.keepTextDraftsFor('u1')
    first.textDrafts.set('c1', '我的草稿')
    first.forgetTextDrafts()
    expect((await reload()).textDrafts.size).toBe(0)
  })

  it('still works in memory when storage is blocked', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const m = await reload()
    m.textDrafts.set('c1', '草稿')
    expect(m.textDrafts.get('c1')).toBe('草稿')
    get.mockRestore()
    set.mockRestore()
  })
})
