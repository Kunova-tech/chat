// 发件箱：点了发送、服务器还没确认的消息（messageStore 的 pending），存在这台设备上（localStorage）。
// 断网时发了几条再刷新页面、关掉再打开，这几条还在列表里「发送中」，连上后用原来的 clientMsgId 接着发（服务器按它去重，ADR-0005），
// 不会丢也不会重复。没发成的（服务器拒绝了）也留着，还能重试或删掉。
// 和输入框草稿（textDrafts）一样记着是谁的：换了人登录就丢掉上一个人的，退出登录时清掉。
// 附件是传好以后才进发件箱的，这里只存它们的 id 和名字；文件本身在服务器上（还没传完的在 attachmentDrafts 自己存）。
// 浏览器不让用 localStorage（无痕模式、禁用网站数据）时只在内存里，和以前一样。
// 同一个浏览器开着两个页面时，后写的那个会盖掉先写的（各自内存里的还在、照样发），刷新时可能少恢复几条，这种情况先不管。
import { useMessageStore, type PendingMessage } from './messageStore'
import { retryPending } from './sync'

const KEY = 'chat:outbox'

type Saved = { user: string; pending: PendingMessage[] }

let owner: string | null = null
let unsubscribe: (() => void) | null = null

function read(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const saved = JSON.parse(raw) as Partial<Saved>
    if (typeof saved.user !== 'string' || !Array.isArray(saved.pending)) return null
    const pending = saved.pending.filter(
      (p): p is PendingMessage =>
        !!p && typeof p.clientMsgId === 'string' && typeof p.conversationId === 'string' && typeof p.body === 'string',
    )
    return { user: saved.user, pending }
  } catch {
    return null
  }
}

function write(pending: Record<string, PendingMessage[]>) {
  if (!owner) return
  try {
    const list = Object.values(pending).flat()
    if (list.length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ user: owner, pending: list } satisfies Saved))
  } catch {
    // 存不下就只在内存里
  }
}

/**
 * 知道登录的是谁以后（打开页面、登录成功）：是存发件箱的那个人，就把上次没发出去的放回列表、接着发；
 * 不是就丢掉上一个人的。之后发件箱一变就存。同一个人再叫一次不做事
 */
export function keepOutboxFor(userId: string) {
  if (owner === userId && unsubscribe) return
  const store = useMessageStore.getState()
  // 这一页里上一个人还没发出去的（被踢下线后别人登录）：不能用新登录的人发
  if (owner !== null && owner !== userId) store.dropAllPending()
  owner = userId
  const saved = read()
  if (saved && saved.user === userId) {
    const have = new Set(Object.values(useMessageStore.getState().pending).flat().map((p) => p.clientMsgId))
    for (const p of saved.pending) if (!have.has(p.clientMsgId)) store.addPending(p)
  }
  write(useMessageStore.getState().pending)
  unsubscribe?.()
  unsubscribe = useMessageStore.subscribe((state, before) => {
    if (state.pending !== before.pending) write(state.pending)
  })
  // 断网时这里发不出去，留在「发送中」，连上后 resyncAll 会再发；同一条不会同时发两次（sync 的 delivering）
  retryPending()
}

/** 退出登录：这台设备上没发出去的消息全清掉，下一个人看不到、也不会替他发 */
export function forgetOutbox() {
  unsubscribe?.()
  unsubscribe = null
  owner = null
  useMessageStore.getState().dropAllPending()
  try {
    localStorage.removeItem(KEY)
  } catch {
    // 本来就存不了
  }
}
