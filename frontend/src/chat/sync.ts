// 消息的拉取、补齐和发送。所有写操作走 HTTP（ADR-0003），推送只用来更快地知道有新东西。
import type { QueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import {
  addReaction,
  clearConversation,
  dropConversation,
  editMessage,
  fetchMessages,
  findConversation,
  hideMessages,
  patchConversation,
  recallMessage,
  removeConversation,
  removeReaction,
  sendMessage,
  type Outgoing,
} from '../api/conversations'
import type { Attachment, FileQuote, Message, StickerInfo } from '../api/types'
import { uuid } from '../lib/uuid'
import { refreshShared } from './detailsPanelState'
import { withNewMessage } from './lastMessage'
import { dropCachedConversation, mayHaveCached, takeCachedConversation } from './localCache'
import { syncStep, useMessageStore, type PendingMessage } from './messageStore'
import { reactWith, shownMessage } from './myReactions'
import { useRecentStickers } from './recentStickers'

const PAGE = 50
const CATCH_UP_PAGE = 200
/** 离开会话后内存里最多留最新的这么多条，翻过的更早的放掉（再往上翻时重新拉） */
export const KEEP_AFTER_LEAVING = 50

let queryClient: QueryClient | null = null

/** realtime 启动时传进来，发送成功后顺便更新会话列表缓存 */
export function bindQueryClient(client: QueryClient | null) {
  queryClient = client
}

const store = () => useMessageStore.getState()

/**
 * 请求发出去之前叫一次，回来后问它：这期间退出登录、换人登录了吗。是的话结果是上一个人的，不能放进内存
 * （放进去还会被本地缓存存到下一个人名下）
 */
function sinceReset() {
  const { epoch } = store()
  return () => store().epoch !== epoch
}

/** 正在拉第一页的会话：提前拉（warmConversation）和打开会话时拉的是同一个请求 */
const firstPages = new Map<string, Promise<void>>()

function loadFirstPage(conversationId: string): Promise<void> {
  const current = firstPages.get(conversationId)
  if (current) return current
  const outdated = sinceReset()
  const run = (async () => {
    try {
      // 本机存着这个会话：先显示存着的，从它同步到的位置补齐就行
      if (mayHaveCached(conversationId) && (await fromCache(conversationId))) return
      if (outdated()) return
      const page = await fetchMessages(conversationId, { limit: PAGE })
      if (outdated()) return
      store().merge(conversationId, page.messages, {
        loaded: true,
        hasOlder: page.hasMore,
        syncSeq: page.syncSeq ?? 0,
        clearedSeq: page.clearedSeq ?? 0,
      })
    } finally {
      if (!outdated()) firstPages.delete(conversationId)
    }
  })()
  firstPages.set(conversationId, run)
  return run
}

/** 网络问题（不是服务器明确拒绝） */
const offline = (e: unknown) => !(e instanceof ApiError) || e.status === 0

/**
 * 本机缓存（localCache）里有这个会话：放进来马上显示，再从它的 syncSeq 补拉一页。补拉一页还没补完（存着的太旧，中间差太多）：
 * 不用存着的，拉最新一页（不然中间会缺一段）。不再是成员（404 / 403）：删掉存着的。断网：先看存着的，连上后 resyncAll 补齐。
 * 用上了返回 true
 */
async function fromCache(conversationId: string): Promise<boolean> {
  if (store().byConversation[conversationId]?.loaded) return true
  const outdated = sinceReset()
  const cached = await takeCachedConversation(conversationId)
  if (outdated()) return false
  if (!cached || store().byConversation[conversationId]?.loaded) return !!cached
  store().merge(conversationId, cached.messages, {
    loaded: true,
    hasOlder: cached.hasOlder,
    syncSeq: cached.syncSeq,
    clearedSeq: cached.clearedSeq,
    hidden: cached.hidden,
  })
  let page: Awaited<ReturnType<typeof fetchMessages>>
  try {
    page = await fetchMessages(conversationId, { after: cached.syncSeq, limit: CATCH_UP_PAGE })
  } catch (e) {
    if (outdated()) return false
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
      dropCachedConversation(conversationId)
      store().forget(conversationId)
      throw e
    }
    // 断网、服务器出错：先看着存着的，连上以后补（resyncAll）
    return true
  }
  if (outdated()) return false
  if (page.hasMore) {
    dropCachedConversation(conversationId)
    store().forget(conversationId)
    return false
  }
  applyCatchUp(conversationId, page)
  return true
}

/**
 * 会话页打开、或者点「重新加载」时：没拉过就拉（loadLatest），拉过就补齐（catchUp）。
 * 连不上（断网、服务器停了）而消息已经在屏幕上（之前拉过，或者本机缓存的）：不报错，连上后会补（resyncAll）；
 * 顶上的连接状态已经说了断网，消息上面再盖一条「连不上服务器」是多余的
 */
export async function openConversation(conversationId: string) {
  const outdated = sinceReset()
  const loaded = () => !!store().byConversation[conversationId]?.loaded
  try {
    await (loaded() ? catchUp(conversationId) : loadLatest(conversationId))
  } catch (e) {
    if (outdated() || (offline(e) && loaded())) return
    throw e
  }
}

/** 打开会话时：第一次拉最新一页，之前打开过就只补齐 */
export async function loadLatest(conversationId: string) {
  if (!store().byConversation[conversationId]?.loaded) await loadFirstPage(conversationId)
  // 第一页在路上时来的新消息、改动推送不存（还没打开），补一轮把它们拿回来。第一页到了就先画，不等这一轮
  await catchUp(conversationId)
}

/**
 * 地址里已经有会话 id（点了通知、冷启动打开）：马上开始拉它的第一页，不等会话列表、团队列表一层层回来。
 * 之后打开会话时接着用这个请求。没权限、不存在的 id 拉不到就算了，会话页自己会说
 */
export function warmConversation(conversationId: string) {
  if (store().byConversation[conversationId]?.loaded) return
  loadFirstPage(conversationId).catch(() => undefined)
}

/**
 * 往上翻历史。拉下来的都被自己删掉了（一条也不剩）就从最新的拉起：服务器不给自己删掉的，拿到的就是接下来该看到的。
 * 拉来的一页里没有能看的（刚删、服务器还没记好）接着往前拉，不然列表空着就再也翻不动了。
 * beforeMerge：拉回来了、马上要放进列表时叫一次（列表记下眼前看着的位置）
 */
export async function loadOlder(conversationId: string, beforeMerge?: () => void) {
  const reset = sinceReset()
  const trimmed = trims.get(conversationId)
  // 路上离开了会话、更早的已经放掉了：这一页接不上现在最早的那条，放进去中间会缺一段
  const outdated = () => reset() || trims.get(conversationId) !== trimmed
  const entry = () => store().byConversation[conversationId]
  if (!entry()?.loaded) return
  let before = entry()?.messages[0]?.seq
  const missed: Missed = { conversationId, messages: [] }
  onTheWay.add(missed)
  try {
    for (;;) {
      const page = await fetchMessages(conversationId, { before, limit: PAGE })
      if (outdated() || !entry()?.loaded) return
      const had = entry()?.messages[0]?.seq
      const from = Math.min(...page.messages.map((m) => m.seq))
      beforeMerge?.()
      store().merge(conversationId, [...page.messages, ...missed.messages.filter((m) => m.seq >= from)], { hasOlder: page.hasMore })
      if (!page.hasMore || page.messages.length === 0 || entry()?.messages[0]?.seq !== had) return
      before = from
    }
  } finally {
    onTheWay.delete(missed)
  }
}

interface Missed {
  conversationId: string
  messages: Message[]
}
/** 正在拉的更早的页：路上有人改了里面的消息，这一页带回来的可能是改之前的，改动先记在这里，到了一起放 */
const onTheWay = new Set<Missed>()

/** 每个会话放掉过几次更早的消息（trimOlder） */
const trims = new Map<string, number>()

/**
 * 离开会话时：翻过很多历史的，只留最新 KEEP_AFTER_LEAVING 条。不放掉的话一直留在内存里，
 * 下次打开这个会话要把它们全部画一遍（慢手机上很明显）
 */
export function trimOlder(conversationId: string) {
  const entry = store().byConversation[conversationId]
  if (!entry?.loaded || entry.messages.length <= KEEP_AFTER_LEAVING) return
  trims.set(conversationId, (trims.get(conversationId) ?? 0) + 1)
  store().keepLatest(conversationId, KEEP_AFTER_LEAVING)
}

/**
 * 推送、补拉、自己的操作带来的消息放进列表。比拉下来的最早一条还早的（很早的消息被编辑、加了表情）不放：
 * 中间的还没拉，放进去它就成了「最早的一条」，往上翻从它开始，中间那段再也看不到。翻到那里时拉到的就是最新的样子
 */
function mergeRecent(conversationId: string, messages: Message[], extra?: { syncSeq: number }) {
  const entry = store().byConversation[conversationId]
  const oldest = entry?.hasOlder ? entry.messages[0]?.seq : undefined
  const kept = oldest === undefined ? messages : messages.filter((m) => m.seq >= oldest)
  store().merge(conversationId, kept, extra)
  if (kept.length === messages.length) return
  for (const x of onTheWay) if (x.conversationId === conversationId) x.messages.push(...messages.filter((m) => m.seq < oldest!))
  store().confirm(conversationId, messages.map((m) => m.clientMsgId))
}

const running = new Map<string, Promise<void>>()
const again = new Set<string>()

// 清掉以后，还在路上的请求不能再给下一个人用（两个人可能在同一个群里）
useMessageStore.subscribe((state, before) => {
  if (state.epoch === before.epoch) return
  firstPages.clear()
  running.clear()
  again.clear()
})

/**
 * 从已同步的位置补拉到最新：这期间新发的、被编辑、撤回、加表情的消息都会回来。
 * 同一个会话同时只跑一个，跑的过程中又被叫到，就在结束后再跑一轮。
 */
export function catchUp(conversationId: string): Promise<void> {
  const current = running.get(conversationId)
  if (current) {
    again.add(conversationId)
    return current
  }
  const outdated = sinceReset()
  const run = (async () => {
    try {
      do {
        again.delete(conversationId)
        await catchUpOnce(conversationId)
      } while (!outdated() && again.has(conversationId))
    } finally {
      if (!outdated()) running.delete(conversationId)
    }
  })()
  running.set(conversationId, run)
  return run
}

async function catchUpOnce(conversationId: string) {
  const outdated = sinceReset()
  for (;;) {
    const entry = store().byConversation[conversationId]
    if (!entry?.loaded) return
    const page = await fetchMessages(conversationId, { after: entry.syncSeq, limit: CATCH_UP_PAGE })
    if (outdated()) return
    applyCatchUp(conversationId, page)
    if (!page.hasMore) return
  }
}

function applyCatchUp(conversationId: string, page: Awaited<ReturnType<typeof fetchMessages>>) {
  // 别的设备只对自己删掉的、清空的，补拉时一起带回来（删除不占号，推送漏了就靠这里）
  if (page.hiddenIds?.length) store().hide(conversationId, page.hiddenIds)
  if (page.clearedSeq) store().clearUpTo(conversationId, page.clearedSeq)
  mergeRecent(conversationId, page.messages, page.syncSeq === null ? undefined : { syncSeq: page.syncSeq })
}

/**
 * 收到一个带号的消息事件（新消息、新回复、消息变化）。没打开过的会话不存，打开时会拉最新的；
 * 但自己在别的设备发出的消息要从「发送中」里拿掉。
 */
export function receive(seq: number, message: Message) {
  const conversationId = message.conversationId
  const entry = store().byConversation[conversationId]
  if (!entry?.loaded) {
    store().confirm(conversationId, [message.clientMsgId])
    return
  }
  const step = syncStep(entry.syncSeq, seq)
  mergeRecent(conversationId, [message])
  if (step === 'advance') store().advance(conversationId, seq)
  else if (step === 'gap') void catchUp(conversationId)
}

/** 自己的操作，服务器返回了消息的最新状态。不动同步位置：同一号可能还有别的变化要等推送或补拉 */
function accept(message: Message) {
  if (store().byConversation[message.conversationId]?.loaded) mergeRecent(message.conversationId, [message])
  else store().confirm(message.conversationId, [message.clientMsgId])
}

/** 连上之后（第一次、重新连上都是）：所有打开过的会话都补到最新，没发出去的消息重发 */
export async function resyncAll() {
  const ids = Object.entries(store().byConversation)
    .filter(([, entry]) => entry.loaded)
    .map(([id]) => id)
  retryPending()
  await Promise.allSettled(ids.map(catchUp))
}

/** 编辑、撤回、点表情：回来时已经退出登录、换人登录了就不要（那是上一个人的） */
async function acceptFrom(request: Promise<Message>) {
  const outdated = sinceReset()
  const message = await request
  if (!outdated()) accept(message)
}

export async function edit(message: Message, change: Omit<Outgoing, 'replyToId' | 'fileQuote' | 'workCard'>) {
  await acceptFrom(editMessage(message.id, change))
}

export async function recall(message: Message) {
  await acceptFrom(recallMessage(message.id))
  if (queryClient) refreshShared(queryClient, message.conversationId)
}

/** 只对自己删除（一条或多选的几条，同一个会话）：先在本地拿掉，再告诉服务器（失败时抛出去，调用方提示；下次补拉会把它带回来） */
export async function hideForMe(messages: Message[]) {
  if (messages.length === 0) return
  const conversationId = messages[0].conversationId
  const ids = messages.map((m) => m.id)
  const outdated = sinceReset()
  store().hide(conversationId, ids)
  try {
    await hideMessages(ids)
  } catch (e) {
    if (outdated()) return
    // 没删成：拿回来（重新拉这个会话）
    store().forget(conversationId)
    void loadLatest(conversationId)
    throw e
  }
  if (queryClient && !outdated()) refreshShared(queryClient, conversationId)
}

/** 清空聊天记录（只对自己）：清到已经同步到的位置，之后刚到的新消息不清 */
export async function clearHistory(conversationId: string) {
  const upTo = store().byConversation[conversationId]?.syncSeq ?? 0
  const outdated = sinceReset()
  const { clearedSeq } = await clearConversation(conversationId, upTo)
  if (outdated()) return
  historyCleared(conversationId, clearedSeq)
}

function historyCleared(conversationId: string, clearedSeq: number) {
  store().clearUpTo(conversationId, clearedSeq)
  if (queryClient) {
    patchConversation(queryClient, conversationId, (c) => ({
      ...c,
      clearedSeq: Math.max(c.clearedSeq ?? 0, clearedSeq),
      lastReadSeq: Math.max(c.lastReadSeq, clearedSeq),
      unreadCount: c.lastSeq <= clearedSeq ? 0 : c.unreadCount,
      mentionCount: c.lastSeq <= clearedSeq ? 0 : c.mentionCount,
    }))
  }
}

/**
 * 删除聊天（只对自己）：清空记录并从列表里拿掉。清到看到过的位置：没打开过的聊天按列表里的最后一条算，
 * 之后刚到的新消息不清（那样它会留在列表里）
 */
export async function removeChat(conversationId: string, onGone?: () => void) {
  const seen = queryClient ? (findConversation(queryClient, conversationId)?.lastSeq ?? 0) : 0
  const upTo = Math.max(store().byConversation[conversationId]?.syncSeq ?? 0, seen)
  const outdated = sinceReset()
  await removeConversation(conversationId, upTo)
  // 先离开这个聊天（开着的话），再从列表里拿掉：不然页面会先闪一下「找不到」
  onGone?.()
  if (!outdated()) chatRemoved(conversationId, upTo)
}

/**
 * 聊天从我的列表里删掉了，记录清到 clearedSeq（自己刚删的，或者服务器推来的）。
 * 等回答的时候又来了新消息：服务器会把它留在列表里，这里也留着，只清旧的
 */
export function chatRemoved(conversationId: string, clearedSeq: number) {
  const entry = store().byConversation[conversationId]
  const listed = queryClient ? (findConversation(queryClient, conversationId)?.lastSeq ?? 0) : 0
  dropCachedConversation(conversationId)
  if (Math.max(listed, entry?.syncSeq ?? 0, entry?.messages.at(-1)?.seq ?? 0) > clearedSeq) {
    historyCleared(conversationId, clearedSeq)
    // 未读数、置顶以服务器的为准
    if (queryClient) void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'chats' })
    return
  }
  if (queryClient) dropConversation(queryClient, conversationId)
  store().forget(conversationId)
}

/** 点一个表情：马上显示，再告诉服务器；没成功变回原来的，抛出去让调用方提示 */
export async function toggleReaction(message: Message, emoji: string, meId: string) {
  // 看的是画出来的样子：上一下还没等到服务器回，再点一下是去掉
  const mine = shownMessage(message, meId).reactions.some((r) => r.emoji === emoji && r.userIds.includes(meId))
  const outdated = sinceReset()
  await reactWith(message.id, mine ? null : emoji, async () => {
    // 排在后面等的时候退出、换人登录了：不能替下一个人点
    if (!outdated()) await acceptFrom(mine ? removeReaction(message.id, emoji) : addReaction(message.id, emoji))
  })
}

const delivering = new Set<string>()
/** 每个会话一条发送队列：断网时攒下的几条，恢复后按写的顺序一条一条发，顺序不会乱 */
const queues = new Map<string, Promise<void>>()

/**
 * 发消息：先显示在列表里，再发给服务器。断网时留在「发送中」，网络恢复后用同一个 clientMsgId 重发，不会重复。
 * 文件传完才发的（attachmentDrafts）带上点发送时就定好的 clientMsgId 和时间：列表里「上传中」的那条直接变成「发送中」
 */
export function send(
  conversationId: string,
  message: Omit<Outgoing, 'attachmentIds' | 'stickerId' | 'fileQuote'> & { attachments?: Attachment[]; sticker?: StickerInfo; fileQuote?: FileQuote },
  options: { clientMsgId?: string; createdAt?: string } = {},
): string {
  const pending: PendingMessage = {
    clientMsgId: options.clientMsgId ?? uuid(),
    conversationId,
    body: message.body,
    replyToId: message.replyToId ?? null,
    mentionIds: message.mentionIds ?? [],
    mentionsAll: message.mentionsAll ?? false,
    attachments: message.attachments ?? [],
    sticker: message.sticker ?? null,
    ...(message.linkPreview === false ? { noLinkPreview: true } : {}),
    ...(message.fileQuote ? { fileQuote: message.fileQuote } : {}),
    ...(message.workCard ? { workCard: message.workCard } : {}),
    ...(message.keepOriginals ? { keepOriginals: true } : {}),
    createdAt: options.createdAt ?? new Date().toISOString(),
    status: 'sending',
  }
  store().addPending(pending)
  void deliver(pending)
  return pending.clientMsgId
}

export function retry(conversationId: string, clientMsgId: string) {
  store().updatePending(conversationId, clientMsgId, { status: 'sending', errorCode: undefined })
  const pending = store().pending[conversationId]?.find((p) => p.clientMsgId === clientMsgId)
  if (pending) void deliver(pending)
}

/** 刚重新连上：正在等着重试的马上再试（不等间隔），还没在排队的（刷新后放回来的）排进去 */
export function retryPending() {
  for (const wake of [...waiting]) wake()
  for (const list of Object.values(store().pending)) {
    for (const p of list) if (p.status === 'sending') void deliver(p)
  }
}

/** 没发成（断网、服务器出错）等多久再试，之后都按最后一个 */
const RETRY_WAITS = [2000, 4000, 8000, 15_000, 30_000]
/** 服务器连着出错这么多次（约两分钟）就标成失败，让用户决定重试还是删掉，不一直挡着后面的。断网不算，一直等到有网 */
export const MAX_SERVER_ERRORS = 8

const waiting = new Set<() => void>()

/** 等 ms 再试；重新连上了、或者这条不用发了（推送先确认了、退出登录清掉了）就不等满 */
function pause(p: PendingMessage, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      unsubscribe()
      waiting.delete(done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    const unsubscribe = useMessageStore.subscribe(() => {
      if (!stillSending(p)) done()
    })
    waiting.add(done)
  })
}

const stillSending = (p: PendingMessage) =>
  !!store().pending[p.conversationId]?.some((x) => x.clientMsgId === p.clientMsgId && x.status === 'sending')

function deliver(p: PendingMessage): Promise<void> {
  if (delivering.has(p.clientMsgId)) return queues.get(p.conversationId) ?? Promise.resolve()
  delivering.add(p.clientMsgId)
  const next = (queues.get(p.conversationId) ?? Promise.resolve()).then(() => sendUntilSettled(p))
  queues.set(p.conversationId, next)
  return next
}

/** 发到有结果为止：发出去了、服务器拒绝了、或者不用发了。没结果之前占着队首，后面的等它，对方看到的顺序不会乱 */
async function sendUntilSettled(p: PendingMessage) {
  try {
    let serverErrors = 0
    for (let tries = 0; stillSending(p); tries++) {
      const problem = await attempt(p)
      if (!problem) return
      if (problem.status >= 500 && ++serverErrors >= MAX_SERVER_ERRORS) {
        store().updatePending(p.conversationId, p.clientMsgId, { status: 'failed', errorCode: problem.code })
        return
      }
      await pause(p, RETRY_WAITS[Math.min(tries, RETRY_WAITS.length - 1)])
    }
  } finally {
    delivering.delete(p.clientMsgId)
  }
}

/** 发一次。有结果了（成功、被拒绝）返回 null；断网、服务器出错返回原因，由 sendUntilSettled 再试 */
async function attempt(p: PendingMessage): Promise<{ status: number; code: string } | null> {
  const outdated = sinceReset()
  try {
    const message = await sendMessage(p.conversationId, p.clientMsgId, {
      body: p.body,
      replyToId: p.replyToId,
      mentionIds: p.mentionIds,
      mentionsAll: p.mentionsAll,
      attachmentIds: p.attachments.map((a) => a.id),
      ...(p.sticker ? { stickerId: p.sticker.id } : {}),
      ...(p.noLinkPreview ? { linkPreview: false } : {}),
      ...(p.workCard ? { workCard: p.workCard } : {}),
      ...(p.keepOriginals ? { keepOriginals: true } : {}),
      ...(p.fileQuote?.attachment ? {
        fileQuote: { 
          attachmentId: p.fileQuote.attachment.id, version: p.fileQuote.version, page: p.fileQuote.page, sheet: p.fileQuote.sheet,
          cell: p.fileQuote.cell,
        },
      } : {}),
    })
    // 等回答时退出登录、登录过期了：只记下这条发出去了，不放进消息、不改下一个人的会话列表
    if (outdated()) {
      store().confirm(p.conversationId, [p.clientMsgId])
      return null
    }
    accept(message)
    if (queryClient) {
      patchConversation(queryClient, p.conversationId, (c) => ({
        ...withNewMessage(c, message),
        lastSeq: Math.max(c.lastSeq, message.seq),
        lastReadSeq: Math.max(c.lastReadSeq, message.seq),
      }))
    }
    return null
  } catch (e) {
    // 网络问题、服务器出错：保持「发送中」，等一会儿再发；服务器明确拒绝：标成失败
    if (!(e instanceof ApiError)) return { status: 0, code: 'unknown' }
    if (e.status === 0 || e.status >= 500) return { status: e.status, code: e.code }
    // 私聊的对方刚被停用：重新查一次人，输入框会换成「这个账号已停用」
    if (e.code === 'recipient_inactive') void queryClient?.invalidateQueries({ queryKey: ['users'] })
    // 频道刚开了公告模式，或者我刚不是负责人了：重新拉团队和频道，输入框会换成「只有负责人能在这里发消息」
    if (e.code === 'announcement_only') {
      void queryClient?.invalidateQueries({ queryKey: ['teams'], exact: true })
      void queryClient?.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'teams' && q.queryKey[2] === 'conversations' })
    }
    // 贴纸刚被做它的人删了：从「最近用过」里拿掉
    if (e.code === 'invalid_sticker' && p.sticker) useRecentStickers.getState().forget([p.sticker.id])
    store().updatePending(p.conversationId, p.clientMsgId, {
      status: 'failed',
      errorCode: e.code,
    })
    return null
  }
}
