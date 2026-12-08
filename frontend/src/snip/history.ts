// 撤销 / 重做：每一步存一份完整的 Doc（图形不多，复制很便宜）

export interface History<T> {
  past: T[]
  present: T
  future: T[]
}

export function start<T>(value: T): History<T> {
  return { past: [], present: value, future: [] }
}

/** 做了一步新的：能重做的都作废 */
export function push<T>(h: History<T>, value: T): History<T> {
  return { past: [...h.past, h.present], present: value, future: [] }
}

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] }
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }
}
