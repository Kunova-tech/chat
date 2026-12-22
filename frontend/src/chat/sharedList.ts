// 几个标签页共用的一份清单（没发出去的消息、点了发送还在等上传的消息），存在 localStorage 里 { user, [field]: [...] }。
// 每个标签页内存里只有自己的那几条：存的时候先读出最新的，只加、改、删自己的，别的标签页的原样留着。
// 自己存过、现在里面没有了的，是别的标签页拿掉的（发出去了、删掉了、退出登录了），不再放回去。
// 浏览器不让用 localStorage 时读出来是空的、存不下就算了，只在内存里记。

export function sharedList<T>(key: string, field: string, idOf: (item: T) => string, parse: (value: unknown) => T | undefined) {
  /** 这一页存进去过、或者读出来接手了的 */
  let known = new Set<string>()

  function decode(raw: string | null): { user: string; items: T[] } | null {
    if (!raw) return null
    try {
      const saved = JSON.parse(raw) as Record<string, unknown>
      const list = saved[field]
      if (typeof saved.user !== 'string' || !Array.isArray(list)) return null
      return { user: saved.user, items: list.map(parse).filter((x): x is T => x !== undefined) }
    } catch {
      return null
    }
  }

  function write(user: string, items: T[]) {
    if (items.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify({ user, [field]: items }))
  }

  return {
    /** 知道登录的是谁了：读出这个人存着的，这一页接手；存着的是别人的（换了人登录）就删掉 */
    claim(user: string): T[] {
      known = new Set()
      try {
        const saved = decode(localStorage.getItem(key))
        if (saved?.user !== user) {
          localStorage.removeItem(key)
          return []
        }
        known = new Set(saved.items.map(idOf))
        return saved.items
      } catch {
        return []
      }
    },

    /** 这一页现在有的就是 mine */
    save(user: string, mine: T[]) {
      try {
        const saved = decode(localStorage.getItem(key))
        // 别的标签页里换人登录了，这一页还没发现：不动那个人的
        if (saved && saved.user !== user) return
        const byId = new Map(mine.map((x) => [idOf(x), x]))
        const kept = (saved?.items ?? []).filter((x) => byId.has(idOf(x)) || !known.has(idOf(x))).map((x) => byId.get(idOf(x)) ?? x)
        const there = new Set(kept.map(idOf))
        const added = mine.filter((x) => !known.has(idOf(x)) && !there.has(idOf(x)))
        write(user, [...kept, ...added])
        known = new Set(byId.keys())
      } catch {
        // 存不下就只在内存里
      }
    },

    /** 退出登录：全清掉 */
    forget() {
      known = new Set()
      try {
        localStorage.removeItem(key)
      } catch {
        // 本来就存不了
      }
    },

    /** 别的标签页从 user 的清单里拿掉了这几条 */
    onRemovedElsewhere(removed: (user: string, items: T[]) => void) {
      window.addEventListener('storage', (e) => {
        if (e.key !== key) return
        const before = decode(e.oldValue)
        if (!before) return
        const after = decode(e.newValue)
        const left = new Set(after?.user === before.user ? after.items.map(idOf) : [])
        const gone = before.items.filter((x) => !left.has(idOf(x)))
        if (gone.length > 0) removed(before.user, gone)
      })
    },
  }
}
