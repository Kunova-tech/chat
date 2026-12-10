// 输入框里打了一半的字，按会话记着：切换会话、刷新页面、关掉再打开，草稿都还在。
// 存在这台设备上（localStorage），记着是谁的草稿：换了人登录就丢掉上一个人的，退出登录时清掉。
// 浏览器不让用 localStorage（无痕模式、禁用网站数据）时只在内存里记，和以前一样。

const KEY = 'chat:text-drafts'

type Saved = { user: string | null; drafts: Record<string, string> }

let owner: string | null = null

function load(): Map<string, string> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return new Map()
    const saved = JSON.parse(raw) as Partial<Saved>
    owner = typeof saved.user === 'string' ? saved.user : null
    const drafts = saved.drafts && typeof saved.drafts === 'object' ? saved.drafts : {}
    return new Map(Object.entries(drafts).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''))
  } catch {
    return new Map()
  }
}

function save(map: Map<string, string>) {
  try {
    const drafts = Object.fromEntries([...map].filter(([, text]) => text.trim() !== ''))
    if (Object.keys(drafts).length === 0 && owner === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ user: owner, drafts } satisfies Saved))
  } catch {
    // 存不下就只在内存里
  }
}

/** 和普通 Map 一样用，改了就顺手存到本机 */
class StoredDrafts extends Map<string, string> {
  private ready = false

  constructor(entries: Map<string, string>) {
    super(entries)
    this.ready = true
  }

  override set(key: string, value: string) {
    super.set(key, value)
    if (this.ready) save(this)
    return this
  }

  override delete(key: string) {
    const had = super.delete(key)
    if (had) save(this)
    return had
  }

  override clear() {
    super.clear()
    if (this.ready) save(this)
  }
}

export const textDrafts: Map<string, string> = new StoredDrafts(load())

/** 有没有哪个会话里打了字还没发 */
export const hasTextDrafts = () => [...textDrafts.values()].some((text) => text.trim() !== '')

/** 登录成功：登录的不是存草稿的那个人，就把上一个人的草稿丢掉 */
export function keepTextDraftsFor(userId: string) {
  if (owner !== null && owner !== userId) textDrafts.clear()
  owner = userId
  save(textDrafts)
}

/** 退出登录：这台设备上的草稿全清掉，下一个人看不到 */
export function forgetTextDrafts() {
  owner = null
  textDrafts.clear()
}
