// 输入框里打了一半的字，按会话记着：切换会话、刷新页面、关掉再打开，草稿都还在。
// 存在这台设备上（draftStorage）：记着是谁的，几个标签页各写各的会话不会互相盖掉。
// 浏览器不让用 localStorage（无痕模式、禁用网站数据）时只在内存里记，和以前一样。
import { draftStorage } from './draftStorage'

const storage = draftStorage('chat:text-drafts', 'drafts', (v) => (typeof v === 'string' && v !== '' ? v : undefined))

/** 和普通 Map 一样用，改了就顺手把这个会话的存到本机 */
class StoredDrafts extends Map<string, string> {
  override set(key: string, value: string) {
    super.set(key, value)
    // 只有空格的不算草稿，不存
    storage.put(key, value.trim() === '' ? undefined : value)
    return this
  }

  override delete(key: string) {
    storage.put(key, undefined)
    return super.delete(key)
  }

  override clear() {
    for (const key of [...this.keys()]) this.delete(key)
  }

  /** 只改内存里的（本机存着的已经是这样了） */
  remember(key: string, value: string | undefined) {
    if (value === undefined) super.delete(key)
    else super.set(key, value)
  }

  /** 内存里的整个换掉，不动本机存着的 */
  replace(entries: Record<string, string>) {
    super.clear()
    for (const [key, value] of Object.entries(entries)) super.set(key, value)
  }
}

const drafts = new StoredDrafts()
drafts.replace(storage.load())
// 别的标签页写的、发出去清掉的：之后在这一页打开那个会话，看到的是最新的
storage.onOtherTab((id, text) => drafts.remember(id, text))

export const textDrafts: Map<string, string> = drafts

/** 有没有哪个会话里打了字还没发 */
export const hasTextDrafts = () => [...textDrafts.values()].some((text) => text.trim() !== '')

/** 登录成功：登录的不是存草稿的那个人，就把上一个人的草稿丢掉 */
export function keepTextDraftsFor(userId: string) {
  drafts.replace(storage.keepFor(userId, Object.fromEntries(drafts)))
}

/** 退出登录：这台设备上的草稿全清掉，下一个人看不到 */
export function forgetTextDrafts() {
  storage.forget()
  drafts.replace({})
}
