// 几个标签页共用的一份清单（没发出去的消息、点了发送还在等上传的消息），localStorage 里每条一个 key（storedEntries），
// 存成 { at, item }：at 是放进来的时间，读出来按它排，先写的先发。
// 每个标签页内存里只有自己的那几条，只加、改、删自己的；两页同时存也不会互相盖掉。
// 自己存过、现在里面没有了的，是别的标签页拿掉的（发出去了、删掉了、退出登录了），不再放回去。
// 浏览器不让用 localStorage 时读出来是空的、存不下就算了，只在内存里记。
import { entryKey, entryOf, parseJson, storedEntries } from './storedEntries'

export function sharedList<T>(key: string, field: string, idOf: (item: T) => string, parse: (value: unknown) => T | undefined) {
  /** 这一页存进去过、或者读出来接手了的，和它们放进来的时间 */
  let known = new Map<string, number>()
  let lastAt = 0
  /** 同一毫秒里放进来的几条也要分出先后 */
  const nextAt = () => (lastAt = Math.max(Date.now(), lastAt + 1))

  function decode(raw: string | null): { at: number; item: T } | null {
    const saved = parseJson(raw) as { at?: unknown; item?: unknown } | null | undefined
    const item = parse(saved?.item)
    return item === undefined ? null : { at: typeof saved?.at === 'number' ? saved.at : 0, item }
  }

  const put = (user: string, item: T, at: number) =>
    localStorage.setItem(entryKey(key, user, idOf(item)), JSON.stringify({ at, item }))

  /** 以前整份存在一个 key 里（{ user, [field]: [...] }）：拆开放好 */
  function splitOld() {
    const raw = localStorage.getItem(key)
    if (raw === null) return
    const old = parseJson(raw) as Record<string, unknown> | null | undefined
    if (typeof old?.user === 'string' && Array.isArray(old[field])) {
      for (const item of old[field].map(parse)) if (item !== undefined) put(old.user, item, nextAt())
    }
    localStorage.removeItem(key)
  }

  return {
    /** 知道登录的是谁了：读出这个人存着的，这一页接手；存着的是别人的（换了人登录）就删掉 */
    claim(user: string): T[] {
      known = new Map()
      try {
        splitOld()
        const mine: { at: number; item: T }[] = []
        for (const e of storedEntries(key)) {
          const saved = e.user === user ? decode(localStorage.getItem(e.key)) : null
          if (saved) mine.push(saved)
          else localStorage.removeItem(e.key)
        }
        mine.sort((a, b) => a.at - b.at)
        for (const { at, item } of mine) {
          known.set(idOf(item), at)
          lastAt = Math.max(lastAt, at)
        }
        return mine.map((x) => x.item)
      } catch {
        return []
      }
    },

    /** 这一页现在有的就是 mine */
    save(user: string, mine: T[]) {
      try {
        // 别的标签页里换人登录了，这一页还没发现：不动那个人的，也不把上一个人的放回去
        if (storedEntries(key).some((e) => e.user !== user)) return
        const ids = new Set(mine.map(idOf))
        for (const id of [...known.keys()]) {
          if (ids.has(id)) continue
          localStorage.removeItem(entryKey(key, user, id))
          known.delete(id)
        }
        for (const item of mine) {
          const id = idOf(item)
          const before = known.get(id)
          const raw = localStorage.getItem(entryKey(key, user, id))
          // 存过、现在没有了：别的标签页拿掉的
          if (before !== undefined && raw === null) continue
          const at = before ?? decode(raw)?.at ?? nextAt()
          if (raw !== JSON.stringify({ at, item })) put(user, item, at)
          known.set(id, at)
        }
      } catch {
        // 存不下就只在内存里
      }
    },

    /** 退出登录：全清掉 */
    forget() {
      known = new Map()
      try {
        localStorage.removeItem(key)
        for (const e of storedEntries(key)) localStorage.removeItem(e.key)
      } catch {
        // 本来就存不了
      }
    },

    /** 别的标签页从 user 的清单里拿掉了这几条 */
    onRemovedElsewhere(removed: (user: string, items: T[]) => void) {
      window.addEventListener('storage', (e) => {
        if (e.key === null || e.newValue !== null) return
        const entry = entryOf(key, e.key)
        const before = entry && decode(e.oldValue)
        if (before) removed(entry.user, [before.item])
      })
    },
  }
}
