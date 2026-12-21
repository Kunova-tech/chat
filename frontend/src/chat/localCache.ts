// 本地缓存：会话列表和最近打开过的会话的最新消息存在这台设备上（IndexedDB），打开 Chat、点开会话时先显示存着的，
// 同时照常去服务器拉；断网时也能看。消息按同步规则补齐（ADR-0015）：存着的是「同步到 syncSeq 时」的样子，
// 打开时从 syncSeq 往后补拉，这期间的新消息、编辑、撤回、清空、只对自己删除都会回来，和一直开着页面一样。
//
// 存什么：我是谁、团队列表、每个团队的频道列表和成员、聊天列表、聊天里的人（react-query 的这几个查询，见 QUERIES）；
// 最近打开过的 MAX_CONVERSATIONS 个会话，每个最新 MESSAGES_PER_CONVERSATION 条。
// 记着是谁的：换了人登录就全丢掉；退出登录、被服务器请出去（停用、重设密码、登录过期）全清（keepLocalCacheFor / clearLocalCache）。
// 浏览器不让用 IndexedDB（无痕模式、禁用网站数据）时什么都不存，和以前一样。
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { Message } from '../api/types'
import { useMessageStore, type ConversationMessages } from './messageStore'

const DB = 'chat-cache'
const STORE = 'entries'
export const MAX_CONVERSATIONS = 30
export const MESSAGES_PER_CONVERSATION = 50
/** 等本机缓存读出来最多等多久（打开会话时）：再慢就直接问服务器 */
const READ_WAIT_MS = 300

interface Entry {
  key: string
  owner: string
  savedAt: number
  /** 查询：react-query 的 key 和数据 */
  queryKey?: QueryKey
  data?: unknown
  /** 会话的消息 */
  conversation?: CachedConversation
}

/** 一个会话存着的样子：最新几条、同步到哪、清空到哪、只对自己删掉的 */
export interface CachedConversation {
  messages: Message[]
  hasOlder: boolean
  syncSeq: number
  clearedSeq: number
  hidden: string[]
}

/**
 * 存哪些查询，存的时候用什么名字。按 id 找人的查询（usePeople，key 是这一组人的 id）各处各问各的一组，
 * 不一份份存：合成一份「认识的人」（PEOPLE），哪组人都在里面就拿它填上（seedPeople）
 */
function storageName(key: QueryKey): string | null {
  const [a, b, c] = key as unknown[]
  if (key.length === 1 && (a === 'me' || a === 'teams' || a === 'chats')) return `query:${a}`
  if (a === 'teams' && typeof b === 'string' && (c === 'conversations' || c === 'members') && key.length === 3) return `query:teams:${b}:${c}`
  if (a === 'users' && b === 'ids' && key.length === 3) return PEOPLE
  return null
}

const PEOPLE = 'people'
/** 最多记多少个人 */
const MAX_PEOPLE = 3000
type Person = { id: string }
/** 读出来的「认识的人」，和存的时间 */
let people = new Map<string, Person>()
let peopleSavedAt = 0

let opening: Promise<IDBDatabase | null> | null = null
/** 打开好了的库（有了就不再等一轮：页面关掉时存，要当场开始，晚一点页面就没了） */
let opened: IDBDatabase | null = null
let owner: string | null = null
let ready: Promise<void> = Promise.resolve()
let started = false
/** 本机的还在读 */
let reading = false
/** 读出来、还没用过的会话（打开时拿一次就删掉，之后以内存里的为准） */
const conversations = new Map<string, CachedConversation>()
/** 每个会话上次存的那一份（没变就不再存） */
const saved = new Map<string, ConversationMessages>()
/** 存过消息的会话，最近存的在后面（超过 MAX_CONVERSATIONS 就删最早的） */
let recent: string[] = []

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE, { keyPath: 'key' })
      }
      req.onsuccess = () => {
        opened = req.result
        resolve(req.result)
      }
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

/** 在一个事务里改；出错就算了（缓存只是让打开快一点，存不下不影响别的） */
async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = opened ?? (await open())
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      change(tx.objectStore(STORE))
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}

async function readAll(): Promise<Entry[]> {
  const db = await open()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      req.onsuccess = () => resolve(req.result as Entry[])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

const valid = (e: unknown): e is Entry =>
  !!e && typeof (e as Entry).key === 'string' && typeof (e as Entry).owner === 'string' && typeof (e as Entry).savedAt === 'number'

/**
 * 页面一打开就叫（main.tsx）：读出本机存着的，查询还没有数据的先填上（照常马上去服务器拉新的），会话的消息留着等打开时用；
 * 之后查询、消息一变就存。不挡页面：读出来之前问到了服务器的，就不用存着的。
 * 用存着的「我是谁」时叫 onCachedMe（main.tsx 传 api/account 的 adoptUser）：「我是谁」一分钟内不再问服务器，
 * 没发出去的消息、草稿是在问到以后才认领、放回来的，不叫的话刷新后一分钟内它们不见、也不发
 */
export function startLocalCache(client: QueryClient, onCachedMe?: (userId: string) => void) {
  if (started) return
  started = true
  reading = true
  ready = (async () => {
    const entries = (await readAll()).filter(valid)
    const me = entries.find((e) => e.key === 'query:me')
    const who = me?.owner
    // 没有「我是谁」，或者混着别人的（不该有）：都不用
    if (!who || entries.some((e) => e.owner !== who)) {
      if (entries.length > 0) await write((store) => store.clear())
      return
    }
    // 读的过程中服务器已经说了没登录：不用，清掉
    if (client.getQueryData(['me']) === null) {
      await write((store) => store.clear())
      return
    }
    // 读的过程中已经知道登录的是别人了：不用，也从本机删掉（不然下次打开会先显示一下上一个人的）
    if (owner !== null && owner !== who) {
      await write((store) => store.clear())
      return
    }
    owner = who
    for (const e of entries) {
      if (e.key === PEOPLE && Array.isArray(e.data)) {
        people = new Map((e.data as Person[]).map((x) => [x.id, x]))
        peopleSavedAt = e.savedAt
        continue
      }
      if (e.queryKey && e.data !== undefined && client.getQueryData(e.queryKey) === undefined) {
        client.setQueryData(e.queryKey, e.data, { updatedAt: e.savedAt })
      }
    }
    for (const q of client.getQueryCache().findAll({ queryKey: ['users', 'ids'] })) seedPeople(client, q.queryKey)
    const shown = client.getQueryData<{ id: string } | null>(['me'])
    if (shown?.id === who) onCachedMe?.(who)
    const byTime = entries.filter((e) => e.conversation).sort((a, b) => a.savedAt - b.savedAt)
    for (const e of byTime) {
      const id = e.key.slice('messages:'.length)
      conversations.set(id, e.conversation!)
      recent.push(id)
    }
  })().finally(() => {
    reading = false
  })
  watchQueries(client)
  watchMessages()
}

/** 知道登录的是谁以后（打开页面、登录成功）：不是存缓存的那个人，就把存着的全丢掉 */
export function keepLocalCacheFor(userId: string) {
  if (owner !== null && owner !== userId) {
    dropAll()
    // 上一个人拉下来的消息也不留在内存里（不然一改动就会当成这个人的存下来）
    useMessageStore.getState().resetMessages()
  }
  owner = userId
}

/** 退出登录、被服务器请出去：这台设备上存的全清掉 */
export function clearLocalCache() {
  owner = null
  dropAll()
  // 拉下来的消息也不留在内存里（没发出去的在 pending 里，由 outbox 管）。等这一轮画完再清：「我是谁」刚变成空，
  // 聊天页还没撤下来，这时清消息会让它马上重画、读空的「我是谁」，整页报错
  setTimeout(() => {
    if (owner === null) useMessageStore.getState().resetMessages()
  })
}

function dropAll() {
  people = new Map()
  dirtyQueries.clear()
  messagesDirty = false
  conversations.clear()
  saved.clear()
  recent = []
  void write((store) => store.clear())
}

/** 本机可能存着这个会话（还在读，或者读出来有它）：没有就不用等，直接问服务器 */
export const mayHaveCached = (conversationId: string) => started && (reading || conversations.has(conversationId))

/**
 * 打开一个会话时：本机存着它的话给出来（只给一次，之后以内存里的为准）。等本机读出来最多 READ_WAIT_MS，
 * 再慢就当没有（直接问服务器）
 */
export async function takeCachedConversation(conversationId: string): Promise<CachedConversation | null> {
  await Promise.race([ready, new Promise((r) => setTimeout(r, READ_WAIT_MS))])
  const found = conversations.get(conversationId) ?? null
  conversations.delete(conversationId)
  return found
}

/** 这个会话存着的不能用了（不再是成员、删掉了聊天、隔太久补不齐）：从本机删掉 */
export function dropCachedConversation(conversationId: string) {
  conversations.delete(conversationId)
  saved.delete(conversationId)
  recent = recent.filter((id) => id !== conversationId)
  void write((store) => store.delete(`messages:${conversationId}`))
}

// ---------- 存 ----------

/** 攒着没存的：查询（存的名字 → key）、有没有改过的消息 */
const dirtyQueries = new Map<string, QueryKey>()
let messagesDirty = false
let timer: ReturnType<typeof setTimeout> | null = null
let boundClient: QueryClient | null = null

/** 改了先攒着，停下来半秒再一起存；页面关掉、切到后台时马上存（不然刚打开就刷新的会话存不上） */
function later() {
  timer ??= setTimeout(flush, 500)
}

function flush() {
  if (timer) clearTimeout(timer)
  timer = null
  const who = owner
  const client = boundClient
  if (!who || !client) {
    dirtyQueries.clear()
    messagesDirty = false
    return
  }
  const now = Date.now()
  const entries: Entry[] = []
  // 只存登录的这个人的
  const me = client.getQueryData<{ id: string } | null>(['me'])
  if (me && me.id === who) {
    for (const [key, queryKey] of dirtyQueries) {
      if (key === PEOPLE) continue
      const data = client.getQueryData(queryKey)
      if (data !== undefined) entries.push({ key, owner: who, savedAt: now, queryKey, data })
    }
    if (dirtyQueries.has(PEOPLE)) entries.push({ key: PEOPLE, owner: who, savedAt: now, data: knownPeople(client) })
  }
  dirtyQueries.clear()
  let evicted: string[] = []
  if (messagesDirty) {
    messagesDirty = false
    for (const [id, entry] of Object.entries(useMessageStore.getState().byConversation)) {
      if (!entry.loaded || saved.get(id) === entry) continue
      saved.set(id, entry)
      entries.push({ key: `messages:${id}`, owner: who, savedAt: now, conversation: snapshot(entry) })
      recent = [...recent.filter((x) => x !== id), id]
    }
    evicted = recent.length > MAX_CONVERSATIONS ? recent.slice(0, recent.length - MAX_CONVERSATIONS) : []
    recent = recent.slice(-MAX_CONVERSATIONS)
    for (const id of evicted) saved.delete(id)
  }
  if (entries.length === 0 && evicted.length === 0) return
  void write((store) => {
    for (const e of entries) store.put(e)
    for (const id of evicted) store.delete(`messages:${id}`)
  })
}

/** 这一组人（按 id 找人的查询）还没有数据、又都在本机认识的人里：先用存着的填上（标成旧的，照常去问服务器） */
function seedPeople(client: QueryClient, key: QueryKey) {
  const [a, b, ids] = key as unknown[]
  if (a !== 'users' || b !== 'ids' || typeof ids !== 'string' || !ids || people.size === 0) return
  if (client.getQueryData(key) !== undefined) return
  const list: Person[] = []
  for (const id of ids.split(',')) {
    const found = people.get(id)
    if (!found) return
    list.push(found)
  }
  client.setQueryData(key, list, { updatedAt: peopleSavedAt })
}

/** 内存里所有按 id 找人的查询里的人，加上本机原来认识的（这次没问到的人不丢），最多 MAX_PEOPLE 个 */
function knownPeople(client: QueryClient): Person[] {
  const all = new Map(people)
  for (const [, list] of client.getQueriesData<Person[]>({ queryKey: ['users', 'ids'] })) {
    for (const x of list ?? []) {
      all.delete(x.id)
      all.set(x.id, x)
    }
  }
  people = all
  return [...all.values()].slice(-MAX_PEOPLE)
}

const isMe = (key: QueryKey) => key.length === 1 && key[0] === 'me'

function watchQueries(client: QueryClient) {
  boundClient = client
  client.getQueryCache().subscribe((event) => {
    if (event.type === 'added') return seedPeople(client, event.query.queryKey)
    if (event.type !== 'updated' || event.action.type !== 'success') return
    // 服务器说没登录了（被停用、被重设密码、登录过期，各处都是把「我是谁」设成 null）：这台设备上存的全清掉，
    // 不等下一个人登录（公用电脑、交回的电脑上不留着上一个人的聊天）
    if (isMe(event.query.queryKey) && event.query.state.data === null) return clearLocalCache()
    const name = storageName(event.query.queryKey)
    if (!name) return
    dirtyQueries.set(name, event.query.queryKey)
    later()
  })
}

/** 存一个会话：最新几条（只对自己删掉的、清空掉的本来就不在里面），翻过的更早的不存 */
export function snapshot(entry: ConversationMessages): CachedConversation {
  const messages = entry.messages.slice(-MESSAGES_PER_CONVERSATION)
  return {
    messages,
    hasOlder: entry.hasOlder || entry.messages.length > messages.length,
    syncSeq: entry.syncSeq,
    clearedSeq: entry.clearedSeq,
    hidden: entry.hidden.slice(-500),
  }
}

function watchMessages() {
  useMessageStore.subscribe((state, before) => {
    if (state.byConversation === before.byConversation) return
    messagesDirty = true
    later()
  })
  if (typeof window === 'undefined') return
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
}
