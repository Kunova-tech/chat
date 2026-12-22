import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'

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

  // 两个标签页：各有一份内存，共用一个 localStorage。真的浏览器只把 storage 事件发给别的标签页，这里手动发
  const tellOtherTab = (key: string, oldValue: string | null) =>
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: localStorage.getItem(key) }))

  it('two tabs writing in different conversations keep both drafts', async () => {
    const one = await reload()
    one.keepTextDraftsFor('u1')
    const two = await reload()
    two.keepTextDraftsFor('u1')
    one.textDrafts.set('c1', '第一页写的')
    two.textDrafts.set('c2', '第二页写的')
    // 每分钟问一次「我是谁」会再认领一次，也不能拿旧的盖上去
    one.keepTextDraftsFor('u1')
    const after = await reload()
    expect(Object.fromEntries(after.textDrafts)).toEqual({ c1: '第一页写的', c2: '第二页写的' })
    // 一页发出去了，另一页再写别的，发出去的不会又冒出来
    one.textDrafts.set('c1', '')
    two.textDrafts.set('c2', '第二页又写')
    expect(Object.fromEntries((await reload()).textDrafts)).toEqual({ c2: '第二页又写' })
  })

  it('two tabs saving at the very same moment: neither draft is lost', async () => {
    const one = await reload()
    one.keepTextDraftsFor('u1')
    const two = await reload()
    two.keepTextDraftsFor('u1')
    // 第一页读完、正要写的时候，第二页整个存完了
    const write = Storage.prototype.setItem
    let between: (() => void) | null = () => void two.textDrafts.set('c2', '第二页写的')
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      const run = between
      between = null
      run?.()
      write.call(this, key, value)
    })
    one.textDrafts.set('c1', '第一页写的')
    spy.mockRestore()
    expect(Object.fromEntries((await reload()).textDrafts)).toEqual({ c1: '第一页写的', c2: '第二页写的' })
  })

  it('drafts saved by the version before (all in one entry) are still there, only for their owner', async () => {
    localStorage.setItem('chat:text-drafts', JSON.stringify({ user: 'u1', drafts: { c1: '旧版存的' } }))
    const page = await reload()
    expect(page.textDrafts.get('c1')).toBe('旧版存的')
    expect(localStorage.getItem('chat:text-drafts')).toBeNull()
    page.keepTextDraftsFor('u2')
    expect(page.textDrafts.size).toBe(0)
    expect(localStorage.length).toBe(0)
  })

  it('a draft written or cleared in another tab shows up here', async () => {
    const one = await reload()
    one.keepTextDraftsFor('u1')
    one.textDrafts.set('c1', '草稿')
    const old = localStorage.getItem('chat:text-drafts/u1/c1')
    localStorage.removeItem('chat:text-drafts/u1/c1')
    tellOtherTab('chat:text-drafts/u1/c1', old)
    localStorage.setItem('chat:text-drafts/u1/c2', JSON.stringify('那一页写的'))
    tellOtherTab('chat:text-drafts/u1/c2', null)
    expect(Object.fromEntries(one.textDrafts)).toEqual({ c2: '那一页写的' })
  })

  it('a tab still on the previous person neither reads nor overwrites the drafts of who signed in elsewhere', async () => {
    const old = await reload()
    old.keepTextDraftsFor('u1')
    localStorage.setItem('chat:text-drafts/u2/c1', JSON.stringify('乙的草稿'))
    tellOtherTab('chat:text-drafts/u2/c1', null)
    old.textDrafts.set('c9', '甲又打了字')
    expect(old.textDrafts.has('c1')).toBe(false)
    // 这一页也发现换人了：甲的丢掉，乙的留着
    old.keepTextDraftsFor('u2')
    expect(Object.fromEntries(old.textDrafts)).toEqual({ c1: '乙的草稿' })
  })

  it('reply and edit drafts from two tabs are both kept too', async () => {
    const tab = async () => {
      vi.resetModules()
      const [r, e] = await Promise.all([import('./replyDraft'), import('./editDraft')])
      r.keepReplyDraftsFor('u1')
      e.keepEditDraftsFor('u1')
      return { reply: r.useReplyDraft, edit: e.useEditDraft }
    }
    const m = (id: string) => ({ id, conversationId: id, body: id }) as Message
    const one = await tab()
    const two = await tab()
    one.reply.getState().set('c1', m('m1'))
    two.reply.getState().set('c2', m('m2'))
    one.edit.getState().set('c1', m('m1'))
    two.edit.getState().set('c2', m('m2'))
    one.edit.getState().setText('c1', '改到一半')
    const after = await tab()
    expect(Object.keys(after.reply.getState().byConversation).sort()).toEqual(['c1', 'c2'])
    expect(Object.keys(after.edit.getState().byConversation).sort()).toEqual(['c1', 'c2'])
    expect(after.edit.getState().texts.c1).toBe('改到一半')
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
