// 草稿（打了一半的字、正在回复、正在编辑）存在这台设备上的共同部分：localStorage 里一个 key 放 { user, [field]: { 会话 id: 草稿 } }。
// 同一个浏览器可以开着好几个标签页，各自内存里的草稿不一样：存的时候先读出最新的，只改这一个会话的，
// 不能拿自己内存里的整份盖上去（别的标签页刚写的会丢）。
// 记着是谁的：换了人登录就丢掉上一个人的，退出登录时清掉。浏览器不让用 localStorage 时读出来是空的、存不下就算了，只在内存里记。

type Entries<T> = Record<string, T>
type Saved<T> = { user: string | null; entries: Entries<T> }

export function draftStorage<T>(key: string, field: string, parse: (value: unknown) => T | undefined) {
  let owner: string | null = null

  function decode(raw: string | null): Saved<T> | null {
    if (!raw) return null
    try {
      const saved = JSON.parse(raw) as Record<string, unknown>
      const entries: Entries<T> = {}
      for (const [id, value] of Object.entries((saved[field] ?? {}) as Record<string, unknown>)) {
        const parsed = parse(value)
        if (parsed !== undefined) entries[id] = parsed
      }
      return { user: typeof saved.user === 'string' ? saved.user : null, entries }
    } catch {
      return null
    }
  }

  function read(): Saved<T> | null {
    try {
      return decode(localStorage.getItem(key))
    } catch {
      return null
    }
  }

  function write(entries: Entries<T>) {
    try {
      if (Object.keys(entries).length === 0) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify({ user: owner, [field]: entries }))
    } catch {
      // 存不下就只在内存里
    }
  }

  /** 存着的是不是已经换成别人的了（别的标签页里换人登录了，这一页还没发现） */
  const someoneElses = (saved: Saved<T> | null) => !!saved && saved.user !== null && saved.user !== owner

  return {
    /** 页面打开时读出来 */
    load(): Entries<T> {
      const saved = read()
      owner = saved?.user ?? null
      return saved?.entries ?? {}
    },

    /** 改一个会话的草稿；undefined 是没有了 */
    put(conversationId: string, value: T | undefined) {
      const saved = read()
      if (someoneElses(saved)) return
      const { [conversationId]: before, ...rest } = saved?.entries ?? {}
      if (value === undefined && before === undefined) return
      write(value === undefined ? rest : { ...rest, [conversationId]: value })
    },

    /**
     * 知道登录的是谁了。memory 是这一页内存里的，返回之后该用的：
     * 内存里的是别人的就丢掉，再加上本机存着的（是这个人的才用，别人的删掉）
     */
    keepFor(userId: string, memory: Entries<T>): Entries<T> {
      const mine = owner === null || owner === userId ? memory : {}
      owner = userId
      const saved = read()
      if (!saved) return mine
      if (someoneElses(saved)) {
        write({})
        return mine
      }
      // 还没记是谁的：记上
      if (saved.user === null) write(saved.entries)
      return { ...mine, ...saved.entries }
    },

    /** 退出登录：全清掉 */
    forget() {
      owner = null
      write({})
    },

    /** 别的标签页改了草稿：告诉这一页是哪个会话、改成了什么（只说变了的） */
    onOtherTab(changed: (conversationId: string, value: T | undefined) => void) {
      window.addEventListener('storage', (e) => {
        if (e.key !== key) return
        const before = decode(e.oldValue)
        const after = decode(e.newValue)
        if (someoneElses(before) || someoneElses(after)) return
        for (const id of new Set([...Object.keys(before?.entries ?? {}), ...Object.keys(after?.entries ?? {})])) {
          const value = after?.entries[id]
          if (JSON.stringify(value) !== JSON.stringify(before?.entries[id])) changed(id, value)
        }
      })
    },
  }
}
