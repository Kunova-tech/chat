// 发件箱：点了发送、服务器还没确认的消息（messageStore 的 pending），存在这台设备上（localStorage）。
// 断网时发了几条再刷新页面、关掉再打开，这几条还在列表里「发送中」，连上后用原来的 clientMsgId 接着发（服务器按它去重，ADR-0005），
// 不会丢也不会重复。没发成的（服务器拒绝了）也留着，还能重试或删掉。
// 和输入框草稿（textDrafts）一样记着是谁的：换了人登录就丢掉上一个人的，退出登录时清掉。
// 附件是传好以后才进发件箱的，这里只存它们的 id 和名字；文件本身在服务器上（还没传完的在 attachmentDrafts 自己存）。
// 浏览器不让用 localStorage（无痕模式、禁用网站数据）时只在内存里，和以前一样。
//
// 几个标签页共用一份（sharedList），各写各的，不会互相盖掉。每一页只发自己内存里的：别的页新写的不拿过来发，
// 那一页自己会发；那一页没发完就关了，下次打开或刷新任何一页时接着发。刚打开的页会接手本机存着的全部，
// 里面可能有别的页正在发的：两边都按写的顺序发、clientMsgId 一样，服务器只留一条，顺序也不变。
// 别的页发出去了、删掉了、退出登录了，这一页也跟着拿掉，不会再发
import { useMessageStore, type PendingMessage } from './messageStore'
import { sharedList } from './sharedList'
import { retryPending } from './sync'

const storage = sharedList<PendingMessage>('chat:outbox', 'pending', (p) => p.clientMsgId, (v) => {
  const p = v as PendingMessage | null
  return p && typeof p.clientMsgId === 'string' && typeof p.conversationId === 'string' && typeof p.body === 'string' ? p : undefined
})

let owner: string | null = null
let unsubscribe: (() => void) | null = null

const all = () => Object.values(useMessageStore.getState().pending).flat()

storage.onRemovedElsewhere((user, gone) => {
  if (user !== owner) return
  for (const p of gone) useMessageStore.getState().removePending(p.conversationId, p.clientMsgId)
})

/**
 * 知道登录的是谁以后（打开页面、登录成功）：是存发件箱的那个人，就把上次没发出去的放回列表、接着发；
 * 不是就丢掉上一个人的。之后发件箱一变就存。同一个人再叫一次不做事
 */
export function keepOutboxFor(userId: string) {
  if (owner === userId && unsubscribe) return
  unsubscribe?.()
  const store = useMessageStore.getState()
  // 这一页里上一个人还没发出去的（被踢下线后别人登录）：不能用新登录的人发
  if (owner !== null && owner !== userId) store.dropAllPending()
  owner = userId
  const have = new Set(all().map((p) => p.clientMsgId))
  for (const p of storage.claim(userId)) if (!have.has(p.clientMsgId)) store.addPending(p)
  storage.save(userId, all())
  unsubscribe = useMessageStore.subscribe((state, before) => {
    if (state.pending !== before.pending) storage.save(userId, all())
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
  storage.forget()
}
