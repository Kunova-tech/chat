// 草稿（打了一半的字、正在回复、正在编辑）存在这台设备上的共同部分：localStorage 里每个会话一个 key（storedEntries）。
// 同一个浏览器可以开着好几个标签页，各自内存里的草稿不一样：只写这一个会话的，两页同时写不同的会话也不会互相盖掉。
// 记着是谁的：换了人登录就丢掉上一个人的，退出登录时清掉。浏览器不让用 localStorage 时读出来是空的、存不下就算了，只在内存里记。
import { entryKey, entryOf, parseJson, storedEntries } from './storedEntries'

type Entries<T> = Record<string, T>

export function draftStorage<T>(key: string, field: string, parse: (value: unknown) => T | undefined) {
  let owner: string | null = null
  /** 还不知道是谁时存在空名字下 */
  const me = () => owner ?? ''

  /** 以前整份存在一个 key 里（{ user, [field]: {…} }）：拆开放好 */
  function splitOld() {
    const raw = localStorage.getItem(key)
    if (raw === null) return
    const old = parseJson(raw) as Record<string, unknown> | null | undefined
    const user = typeof old?.user === 'string' ? old.user : ''
    for (const [id, value] of Object.entries((old?.[field] ?? {}) as Record<string, unknown>)) {
      if (parse(value) !== undefined) localStorage.setItem(entryKey(key, user, id), JSON.stringify(value))
    }
    localStorage.removeItem(key)
  }

  function read(user: string): Entries<T> {
    const entries: Entries<T> = {}
    for (const e of storedEntries(key)) {
      if (e.user !== user) continue
      const value = parse(parseJson(localStorage.getItem(e.key)))
      if (value !== undefined) entries[e.id] = value
    }
    return entries
  }

  /** 存着别人的：别的标签页里换人登录了，这一页还没发现 */
  const someoneElses = () => storedEntries(key).some((e) => e.user !== '' && e.user !== owner)

  return {
    /** 页面打开时读出来 */
    load(): Entries<T> {
      try {
        splitOld()
        const users = new Set(storedEntries(key).map((e) => e.user).filter((u) => u !== ''))
        // 两个人的都有（换人登录时没清干净）：等知道是谁了再读
        if (users.size > 1) return {}
        owner = [...users][0] ?? null
        return { ...read(''), ...(owner === null ? {} : read(owner)) }
      } catch {
        return {}
      }
    },

    /** 改一个会话的草稿；undefined 是没有了 */
    put(conversationId: string, value: T | undefined) {
      try {
        if (someoneElses()) return
        // 还不知道是谁时写的那份作废
        if (owner !== null) localStorage.removeItem(entryKey(key, '', conversationId))
        const at = entryKey(key, me(), conversationId)
        if (value === undefined) localStorage.removeItem(at)
        else localStorage.setItem(at, JSON.stringify(value))
      } catch {
        // 存不下就只在内存里
      }
    },

    /**
     * 知道登录的是谁了。memory 是这一页内存里的，返回之后该用的：
     * 内存里的是别人的就丢掉，再加上本机存着的（是这个人的才用，别人的删掉）
     */
    keepFor(userId: string, memory: Entries<T>): Entries<T> {
      const mine = owner === null || owner === userId ? memory : {}
      owner = userId
      try {
        for (const e of storedEntries(key)) {
          if (e.user === userId) continue
          // 还没记是谁的：记上
          const raw = e.user === '' ? localStorage.getItem(e.key) : null
          if (raw !== null) localStorage.setItem(entryKey(key, userId, e.id), raw)
          localStorage.removeItem(e.key)
        }
        return { ...mine, ...read(userId) }
      } catch {
        return mine
      }
    },

    /** 退出登录：全清掉 */
    forget() {
      owner = null
      try {
        localStorage.removeItem(key)
        for (const e of storedEntries(key)) localStorage.removeItem(e.key)
      } catch {
        // 本来就存不了
      }
    },

    /** 别的标签页改了草稿：告诉这一页是哪个会话、改成了什么 */
    onOtherTab(changed: (conversationId: string, value: T | undefined) => void) {
      window.addEventListener('storage', (e) => {
        const entry = e.key === null ? null : entryOf(key, e.key)
        if (entry && entry.user !== '' && entry.user === owner) changed(entry.id, parse(parseJson(e.newValue)))
      })
    },
  }
}
