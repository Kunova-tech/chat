/** 能收回的通知：Electron 的 Notification 有 close()，Windows 上会把它从通知中心里拿掉 */
export interface Closable {
  close(): void
}

/** 会话 id 这类键：只认短的字母数字和横线，别的（网页传来的乱东西）不要 */
export function isNoticeKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(value)
}

/**
 * 系统通知按会话记着（像 Teams）：同一个会话来了新的，先收掉上一条再记新的，通知中心里一个会话只留一条；
 * 会话看过了（clear）就把它的通知收掉。记着通知对象也让它不被回收，点通知才一直有用。
 */
export class NoticeBook<T extends Closable> {
  private readonly byKey = new Map<string, T>()

  /** 记下这个会话的新通知，返回被替换掉的旧通知（已经收掉了） */
  replace(key: string, notice: T): T | undefined {
    const old = this.byKey.get(key)
    this.byKey.set(key, notice)
    if (old && old !== notice) close(old)
    return old
  }

  /** 这个会话看过了：收掉它的通知 */
  clear(key: string): void {
    const old = this.byKey.get(key)
    if (!old) return
    this.byKey.delete(key)
    close(old)
  }

  /** 通知自己没了（被点掉、划掉）：只是不再记着，不用再收 */
  forget(key: string, notice: T): void {
    if (this.byKey.get(key) === notice) this.byKey.delete(key)
  }

  get size(): number {
    return this.byKey.size
  }
}

function close(notice: Closable) {
  try {
    notice.close()
  } catch {
    // 已经没了的通知收不掉也没关系
  }
}
