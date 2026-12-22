// 几个标签页共用的东西在 localStorage 里怎么放：一条一个 key，`<前缀>/<用户 id>/<条目 id>`。
// 以前整份放在一个 key 里，要先读、改、再整份写回去：两个标签页正好同时写，后写的会把先写的那条盖掉。
// 一条一个 key，各写各的，不会碰到别的。

/** 这个前缀下存着的每一条是谁的、哪一条 */
export function storedEntries(prefix: string): { key: string; user: string; id: string }[] {
  const found: { key: string; user: string; id: string }[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    const entry = key === null ? null : entryOf(prefix, key)
    if (key !== null && entry) found.push({ key, ...entry })
  }
  return found
}

/** 不是这个前缀下的返回 null */
export function entryOf(prefix: string, key: string): { user: string; id: string } | null {
  if (!key.startsWith(`${prefix}/`)) return null
  const rest = key.slice(prefix.length + 1)
  const slash = rest.indexOf('/')
  return slash < 0 ? null : { user: rest.slice(0, slash), id: rest.slice(slash + 1) }
}

export const entryKey = (prefix: string, user: string, id: string) => `${prefix}/${user}/${id}`

/** 坏了的（不是 JSON）当作没有 */
export function parseJson(raw: string | null): unknown {
  if (raw === null) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}
